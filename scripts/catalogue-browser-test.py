"""Built UI, mocked HTTP catalogue only; no real submissions or Notion writes."""
import asyncio,json,os,uuid
from urllib.parse import urlparse,parse_qs
from pathlib import Path
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1]
BASE=os.environ.get('QUIZ_TEST_URL','http://127.0.0.1:4173/')
async def check(browser,width):
 context=await browser.new_context(viewport={'width':width,'height':844},locale='zh-CN')
 page=await context.new_page();queries=[];errors=[];writes=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 rows=[{'id':str(uuid.UUID(int=i+1)),'title':'今日练习 '+str(i) if i<2 else '历史试卷 '+str(i),'date':'2026-10-29' if i<2 else '2026-10-28','course':'初等数学','chapter':'第三章','topic':'MAP 图示' if i==124 else '数与形','examType':'专项复习','difficulty':'混合','knowledgePointIds':[],'status':'可作答','questionCount':4,'totalPoints':25,'completed':i in [1,2],'completionState':'pending_review' if i==1 else 'completed' if i==2 else 'not_submitted','lastSubmissionId':str(uuid.UUID(int=1000+i)) if i in [1,2] else None,'canAnswer':i!=2,'version':1,'hash':'a'*64,'publishedAt':1} for i in range(130)]
 async def handle(route):
  req=route.request;u=urlparse(req.url);path=u.path
  if req.method!='GET':writes.append(path);return await route.fulfill(json={'ok':True})
  if path=='/api/me':return await route.fulfill(json={'authenticated':True})
  if path=='/api/exams/filters':return await route.fulfill(json={'courses':['初等数学'],'chapters':['第三章'],'topics':['MAP 图示','数与形'],'examTypes':['专项复习'],'difficulties':['混合'],'statuses':['可作答']})
  if path.startswith('/api/attempts/'):return await route.fulfill(json={'id':path.split('/')[-1],'score':15,'max':25,'pending':1,'test':True,'grades':[],'sync':[{'state':'done'}]})
  if path=='/api/exams':
   q={k:v[0] for k,v in parse_qs(u.query).items()};queries.append(q);found=list(rows)
   if q.get('view')=='today':found=[r for r in found if r['date']=='2026-10-29']
   if q.get('view')=='unfinished':found=[r for r in found if not r['completed'] and r['canAnswer']]
   if q.get('view')=='history':found=[r for r in found if r['date']<'2026-10-29' or r['completed']]
   if q.get('q'):found=[r for r in found if any(q['q'] in r[k] for k in ['title','chapter','topic'])]
   if q.get('course'):found=[r for r in found if r['course']==q['course']]
   if q.get('completion')=='unsubmitted':found=[r for r in found if not r['completed']]
   cursor=int(q.get('cursor','0'));return await route.fulfill(json={'items':found[cursor:cursor+20],'nextCursor':str(cursor+20) if len(found)>cursor+20 else None,'today':'2026-10-29','timeZone':'Asia/Shanghai'})
  return await route.fulfill(status=404,json={'error':'unexpected_fixture_route'})
 await page.route('**/api/**',handle)
 await page.goto(BASE,wait_until='networkidle');await page.locator('.paper-card').nth(1).wait_for()
 assert await page.locator('.paper-card').count()==2
 assert await page.locator('.completion.pending_review').count()==1
 await page.get_by_role('button',name='未完成试卷',exact=True).click();await page.get_by_role('button',name='加载更多试卷').wait_for();assert all(not q.get('completion') for q in queries)
 await page.get_by_role('button',name='历史试卷',exact=True).click();await page.get_by_role('button',name='加载更多试卷').wait_for()
 await page.get_by_role('button',name='加载更多试卷').click();await page.wait_for_function("document.querySelectorAll('.paper-card').length===40")
 n=len(queries);search=page.get_by_role('searchbox');await search.fill('M');await search.fill('MA');await search.fill('MAP');await page.wait_for_timeout(650)
 assert len(queries)==n+1,(len(queries),n)
 assert await page.locator('.paper-card').count()==1
 assert 'q=MAP' in page.url
 await page.locator('.exam-filters summary').click();await page.get_by_label('课程',exact=True).select_option('初等数学');await page.wait_for_timeout(150)
 await page.get_by_label('排序方式',exact=True).select_option('date_asc');await page.wait_for_timeout(150)
 await page.go_back();await page.wait_for_timeout(200);assert await page.get_by_label('排序方式',exact=True).input_value()=='date_desc'
 await page.reload(wait_until='networkidle');assert await page.get_by_role('searchbox').input_value()=='MAP';await page.locator('.exam-filters summary').click();assert await page.get_by_label('课程',exact=True).input_value()=='初等数学'
 assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 await page.screenshot(path=str(ROOT/f'evidence/catalogue-{width}.png'),full_page=True)
 await page.get_by_role('button',name='清除搜索与筛选').click();await page.wait_for_function("document.querySelectorAll('.paper-card').length===20")
 archived=page.locator('.paper-card').filter(has_text='历史试卷 2').first
 assert await archived.get_by_role('button',name='再次练习').count()==0
 await archived.get_by_role('button',name='查看作答').click();await page.get_by_role('heading',name='思考已留下。').wait_for();await page.get_by_role('button',name='返回试卷列表').click();await page.locator('.paper-card').first.wait_for();assert 'view=history' in page.url
 assert not errors,errors;assert not writes,writes
 await context.close();print(json.dumps({'width':width,'passed':['today-unfinished-history','cursor-load-more','debounced-search','composed-filters','url-reload-back','mobile-no-overflow','history-result','inactive-no-retake'],'real_writes':0}),flush=True)
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'],proxy={'server':os.environ['HTTPS_PROXY'],'bypass':'127.0.0.1,localhost'})
  try:
   for width in [390,1440]:await check(browser,width)
  finally:await browser.close()
asyncio.run(main())
