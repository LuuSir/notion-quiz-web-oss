"""Production UI with intercepted API fixtures. Never writes to real Notion/D1."""
import asyncio,json,os,re
from pathlib import Path
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1]
EID='10000000-0000-4000-8000-000000000001'
rows=json.loads((ROOT/'test/questions.example.json').read_text())
questions=[]
for row in rows:
 p=row['properties'];questions.append({'id':row['id'],'version':1,'hash':'a'*64,'title':p['题目'],'stem':p['题干']+'\n\n$P_{FA} \\leq \\alpha$','kind':{'单选题':'single','填空题':'text','简答题':'essay'}[p['题型']],'difficulty':p['难度'],'points':p['分值'],'options':[{'id':a,'text':p['选项 '+a]} for a in 'ABCD' if p['选项 '+a]]})
exam={'id':EID,'version':1,'hash':'b'*64,'title':'【联调示例】第三章混合题型 4 题','test':True,'questions':questions}
async def check(browser,width):
 context=await browser.new_context(viewport={'width':width,'height':850},locale='zh-CN')
 page=await context.new_page();state={'signed':False,'submissions':[]};errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 async def handle(route):
  req=route.request;path=req.url.split('/api')[-1].split('?')[0]
  if path=='/me':return await route.fulfill(status=200 if state['signed'] else 401,json={'authenticated':state['signed']})
  if path=='/login':state['signed']=True;return await route.fulfill(json={'ok':True})
  if path=='/uploads':return await route.fulfill(json={'items':[]})
  if path=='/exams/filters':return await route.fulfill(json={})
  if path=='/exams':return await route.fulfill(json={'items':[{'id':EID,'title':exam['title'],'version':1,'hash':exam['hash'],'course':'初等数学','chapter':'第三章','topic':'算术','date':'2026-10-29','examType':'联调测试','difficulty':'混合','questionCount':4,'totalPoints':25,'completionState':'not_submitted','completed':False,'canAnswer':True}], 'nextCursor':None,'today':'2026-10-29','timeZone':'Asia/Shanghai'})
  if path=='/exams/'+EID:return await route.fulfill(json=exam)
  if path.endswith('/submit'):
   state['submissions'].append(json.loads(req.post_data));
   if len(state['submissions'])==1:return await route.abort('failed')
   payload=state['submissions'][-1]
   result={'id':'10000000-0000-4000-8000-000000000002','test':True,'score':15,'max':25,'pending':1,'grades':[{'questionId':q['id'],'questionTitle':q['title'],'score':None if i==3 else 5,'max':q['points'],'verdict':'待复核' if i==3 else '正确','answer':rows[i]['properties']['标准答案'],'explanation':'服务端返回的已提交题目解析','rubric':'仅提交之后可见','userAnswer':payload['answers'][i]['answer'],'thought':payload['answers'][i]['thought']} for i,q in enumerate(questions)]}
   state['result']=result;return await route.fulfill(status=201,json=result)
  if path.startswith('/attempts/'):return await route.fulfill(json={**state['result'],'sync':[{'state':'done'}]*4})
  return await route.fulfill(status=404,json={'error':'unexpected_fixture_route'})
 await page.route('**/api/**',handle)
 await page.goto(os.environ.get('QUIZ_TEST_URL','http://127.0.0.1:4173/'),wait_until='networkidle')
 await page.get_by_label('访问密码').fill('fixture-password');await page.get_by_role('button',name='进入学习空间').click()
 await page.get_by_role('button',name=re.compile('开始练习|继续作答')).click()
 for i in range(4):
  if i<2:await page.locator('input[type=radio]').nth(i).check()
  else:await page.locator('fieldset textarea').first.fill('  直角  ' if i==2 else '每行有三块，共两行。')
  await page.get_by_placeholder('为什么这样选？用了什么公式？哪里还不确定？').fill('第'+str(i+1)+'题的独立思路')
  if i<3:await page.get_by_role('button',name='下一题').click()
 await page.reload(wait_until='networkidle');await page.get_by_role('button',name=re.compile('开始练习|继续作答')).click()
 assert await page.get_by_placeholder('为什么这样选？用了什么公式？哪里还不确定？').input_value()=='第1题的独立思路'
 assert await page.locator('input[type=radio]').nth(0).is_checked()
 assert await page.locator('.katex').count()>0
 assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'Horizontal overflow'
 await page.screenshot(path=str(ROOT/f'evidence/mobile-{width}.png'),full_page=True)
 await page.get_by_role('button',name='第 4 题').click();await page.get_by_role('button',name='检查并提交').click();await page.get_by_role('button',name='确认提交',exact=True).click()
 await page.get_by_role('alert').wait_for();assert await page.evaluate('localStorage.length')==1
 await page.get_by_role('button',name='确认提交',exact=True).click();await page.get_by_role('heading',name='思考已留下。').wait_for()
 assert state['submissions'][0]==state['submissions'][1], 'Retry payload changed'
 assert len({a['thought'] for a in state['submissions'][1]['answers']})==4
 assert state['submissions'][1]['answers'][2]['answer']=='  直角  '
 assert not errors,errors
 await page.screenshot(path=str(ROOT/f'evidence/result-{width}.png'),full_page=True)
 await context.close();print(json.dumps({'width':width,'passed':['choices','per-question-thoughts','draft-restore','math','no-overflow','confirmation','offline-retention','identical-retry','manual-review-display'],'real_notion_writes':False}),flush=True)
async def main():
 (ROOT/'evidence').mkdir(exist_ok=True)
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'],proxy={'server':os.environ['HTTPS_PROXY'],'bypass':'127.0.0.1,localhost'})
  try:
   for width in [390,1440]:await check(browser,width)
  finally:await browser.close()
asyncio.run(main())
