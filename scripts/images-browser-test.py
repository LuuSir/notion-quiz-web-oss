"""Built UI with mocked file/Notion boundaries. No production writes."""
import asyncio,json,os,io
from pathlib import Path
from urllib.parse import urlparse,parse_qs
from PIL import Image,ImageDraw
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1]
base=os.environ.get('QUIZ_TEST_URL','http://127.0.0.1:4173/')
async def check(browser,width):
 context=await browser.new_context(viewport={'width':width,'height':900},locale='zh-CN');page=await context.new_page();errors=[];state={'images':{},'puts':[],'result':None,'first_lost':False,'reject_before_create':True,'submits':[]}
 page.on('pageerror',lambda e:errors.append(str(e)))
 e={'id':'10000000-0000-4000-8000-000000000001','version':1,'hash':'a'*64,'title':'照片联调示例','test':True,'questions':[{'id':'10000000-0000-4000-8000-000000000003','version':1,'hash':'b'*64,'title':'手写解答','stem':'请给出手写推导。','kind':'essay','difficulty':'综合','points':10,'options':[]}]}
 image=Image.new('RGB',(600,300),'white');ImageDraw.Draw(image).text((30,60),'PHOTO UPLOAD TEST - NOT A FORMAL ANSWER',fill='black');buffer=io.BytesIO();image.save(buffer,format='PNG');png=buffer.getvalue()
 async def handle(route):
  req=route.request;u=urlparse(req.url);path=u.path;q={k:v[0] for k,v in parse_qs(u.query).items()}
  if path=='/api/me':return await route.fulfill(json={'authenticated':True})
  if path=='/api/exams/filters':return await route.fulfill(json={})
  if path=='/api/exams':return await route.fulfill(json={'items':[{**e,'completionState':'not_submitted','completed':False,'canAnswer':True,'questionCount':1,'totalPoints':10}], 'nextCursor':None})
  if path=='/api/exams/'+e['id']:return await route.fulfill(json=e)
  if path=='/api/uploads':return await route.fulfill(json={'items':[x for x in state['images'].values() if x['clientId']==q['clientId']]})
  if path.startswith('/api/uploads/'):
   id=path.split('/')[3]
   if path.endswith('/content'):return await route.fulfill(body=png,content_type='image/png')
   if req.method=='DELETE':
    if id not in state['images']:return await route.fulfill(status=404,json={'error':'image_not_found'})
    state['images'].pop(id,None);return await route.fulfill(json={'deleted':True})
   if req.method=='PUT':
    if state['reject_before_create']:state['reject_before_create']=False;return await route.fulfill(status=429,json={'error':'image_daily_limit'})
    state['puts'].append(id);assert req.headers['content-type']=='image/jpeg';assert req.post_data_buffer[:3]==b'\xff\xd8\xff';state['images'][id]={'id':id,'state':'ready','clientId':q['clientId']}
    await asyncio.sleep(.3)
    if not state['first_lost']:state['first_lost']=True;return await route.abort('failed')
    return await route.fulfill(status=201,json={'id':id})
  if path.endswith('/submit'):
   payload=json.loads(req.post_data);state['submits'].append(payload);a=payload['answers'][0];assert len(a['attachments'])==1
   result={'id':'10000000-0000-4000-8000-000000000004','score':0,'max':10,'pending':1,'test':True,'grades':[{'questionId':a['questionId'],'questionTitle':'手写解答','score':None,'max':10,'verdict':'待复核','userAnswer':'','thought':a['thought'],'attachments':a['attachments'],'answer':'参考答案','explanation':'待人工复核','rubric':'人工复核'}]};state['result']=result;return await route.fulfill(json=result)
  if path.startswith('/api/attempts/'):return await route.fulfill(json={**state['result'],'sync':[{'state':'done'}]})
  return await route.fulfill(status=404,json={'error':'unexpected_fixture'})
 await page.route('**/api/**',handle);await page.goto(base,wait_until='networkidle');await page.get_by_role('button',name='开始练习').click();await page.get_by_label('选择作答照片').wait_for(state='attached')
 assert await page.get_by_label('拍摄作答照片').get_attribute('capture')=='environment'
 await page.get_by_label('选择作答照片').set_input_files({'name':'handwriting.png','mimeType':'image/png','buffer':png})
 await page.get_by_role('button',name='取消此照片',exact=True).wait_for();await page.get_by_role('button',name='取消此照片',exact=True).click();await page.wait_for_function("!document.querySelector('input[aria-label=选择作答照片]').disabled");await page.get_by_label('选择作答照片').set_input_files({'name':'handwriting.png','mimeType':'image/png','buffer':png})
 await page.get_by_role('button',name='重试上传',exact=True).wait_for();await page.get_by_role('button',name='重试上传',exact=True).click();await page.locator('.answer-image-grid img').wait_for();assert state['puts'][0]==state['puts'][1]
 assert await page.locator('.answer-image-grid img').count()==1
 await page.reload(wait_until='networkidle');await page.get_by_role('button',name='继续作答').click();await page.locator('.answer-image-grid img').wait_for();assert await page.locator('.answer-image-grid img').count()==1
 await page.get_by_role('button',name='移除照片 1').click();await page.wait_for_function("document.querySelectorAll('.answer-image-grid img').length===0")
 await page.get_by_label('选择作答照片').set_input_files({'name':'handwriting.png','mimeType':'image/png','buffer':png});await page.locator('.answer-image-grid img').wait_for()
 await page.get_by_placeholder('为什么这样选？用了什么公式？哪里还不确定？').fill('这是一张手写推导照片。')
 assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth');await page.screenshot(path=str(ROOT/f'evidence/images-answer-{width}.png'),full_page=True)
 await page.get_by_role('button',name='检查并提交').click();await page.get_by_role('button',name='确认提交',exact=True).click();await page.get_by_role('heading',name='思考已留下。').wait_for();assert await page.locator('.answer-image-grid img').count()==1;assert await page.get_by_text('见作答照片',exact=False).count()>=1
 assert await page.get_by_role('button',name='移除照片 1').count()==0;assert len(state['submits'])==1;assert not errors,errors
 await page.screenshot(path=str(ROOT/f'evidence/images-result-{width}.png'),full_page=True);await context.close();print(json.dumps({'width':width,'passed':['camera-input','client-jpeg-compression','lost-response-same-id-retry','question-draft-restoration','remove-before-submit','photo-only-manual-review','result-gallery','no-overflow'],'real_notion_writes':False}),flush=True)
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'],proxy={'server':os.environ['HTTPS_PROXY'],'bypass':'127.0.0.1,localhost'})
  try:
   for width in [390,1440]:await check(browser,width)
  finally:await browser.close()
asyncio.run(main())
