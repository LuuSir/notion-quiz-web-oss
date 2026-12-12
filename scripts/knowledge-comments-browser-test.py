"""Real compose and navigation JS with mocked external boundaries; no production writes."""
import asyncio,json,subprocess
from pathlib import Path
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1]
NODE='node'
subprocess.run([str(ROOT/'node_modules/.bin/esbuild'),'site/comments.ts','--bundle','--platform=node','--format=esm','--outfile=/tmp/knowledge-comments-fixture.mjs'],cwd=ROOT,check=True,capture_output=True)
node={'id':'10000000-0000-4000-8000-000000000005','title':'几何基础 <img src=x onerror=alert(1)>','course':'初等数学','chapter':'第三章'}
source="import {renderCommentPage,commentCSS,commentScript,nativeCommentScript} from '/tmp/knowledge-comments-fixture.mjs';const node="+json.dumps(node,ensure_ascii=False)+";console.log(JSON.stringify({html:renderCommentPage(node),embedded:renderCommentPage(node,true),css:commentCSS,script:commentScript,native:nativeCommentScript}));"
assets=json.loads(subprocess.check_output([NODE,'--input-type=module','-e',source],text=True))
async def check(browser,width):
 context=await browser.new_context(viewport={'width':width,'height':900},locale='zh-CN');page=await context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 state={'signed':False,'posts':[],'done':False,'lost':False}
 comment={'id':'10000000-0000-4000-8000-000000000006','pageId':node['id'],'text':'为什么成立？<script>throw Error(1)</script>','createdAt':1700000000000,'status':'queued'}
 async def handle(route):
  r=route.request;path=r.url.split('fixture.test',1)[1].split('?')[0]
  if path.endswith('/comment-app.js'):return await route.fulfill(body=assets['script'],content_type='text/javascript')
  if path.endswith('/native-comment.js'):return await route.fulfill(body=assets['native'],content_type='text/javascript')
  if path.endswith('.css'):return await route.fulfill(body=assets['css'],content_type='text/css')
  if path=='/_knowledge/api/me':return await route.fulfill(status=200 if state['signed'] else 401,json={'authenticated':True} if state['signed'] else {'error':'login_required'})
  if path=='/_knowledge/api/login':state['signed']=True;return await route.fulfill(json={'ok':True})
  if path=='/_knowledge/api/logout':state['signed']=False;return await route.fulfill(json={'ok':True})
  if path.endswith('/comments') and r.method=='POST':
   state['posts'].append(json.loads(r.post_data));assert set(state['posts'][-1])=={'clientId','text'}
   if not state['lost']:state['lost']=True;return await route.abort('failed')
   return await route.fulfill(status=202,json={'id':comment['id'],'status':'queued'})
  if path.endswith('/comments/'+comment['id']):return await route.fulfill(json={**comment,'status':'done' if state['done'] else 'queued'})
  if path.endswith('/comments'):return await route.fulfill(json={'node':node,'items':[{**comment,'status':'done' if state['done'] else 'queued'}] if state['posts'] else []})
  if path.startswith('/_knowledge/node/'):
   id=path.split('/')[-1];return await route.fulfill(status=200 if id==node['id'] else 404,json=node if id==node['id'] else {'error':'not_found'})
  if path.startswith('/_knowledge/comments/'):return await route.fulfill(body=assets['embedded'] if 'embed=1' in r.url else assets['html'],content_type='text/html')
  return await route.fulfill(body='<html><head><link rel="stylesheet" href="/_knowledge/comment.css"></head><body style="margin:0"><h1>Notion detail fixture</h1><div style="height:3000px">Scrollable notes</div><script src="/_knowledge/native-comment.js"></script></body></html>',content_type='text/html')
 await page.route('https://fixture.test/**',handle)
 await page.goto('https://fixture.test/_knowledge/comments/'+node['id']);await page.locator('#login-box').wait_for(state='visible');assert await page.get_by_role('heading',name=node['title'],exact=True).count()==1
 await page.get_by_label('访问密码').fill('fixture-password');await page.get_by_role('button',name='登录',exact=True).click();await page.locator('#editor-box').wait_for(state='visible');assert await page.locator('#password').input_value()==''
 await page.get_by_label('评论内容').fill(comment['text']);await page.reload();await page.locator('#editor-box').wait_for(state='visible');assert await page.get_by_label('评论内容').input_value()==comment['text']
 await page.get_by_role('button',name='发布到 Notion',exact=True).click();await page.locator('#comment-error').wait_for(state='visible');await page.get_by_role('button',name='重试同一次发送').click();await page.wait_for_function("!!JSON.parse(localStorage.getItem('knowledge-comment:v1:'+document.querySelector('[data-page-id]').dataset.pageId)).pendingId")
 assert state['posts'][0]==state['posts'][1];assert len(state['posts'])==2
 await page.reload();await page.locator('#editor-box').wait_for(state='visible');assert await page.get_by_label('评论内容').is_disabled();state['done']=True
 await page.wait_for_function("document.querySelector('#comment-status').textContent.includes('已发布')");assert len(state['posts'])==2;assert await page.get_by_label('评论内容').input_value()==''
 assert await page.locator('#comment-history p').inner_text()==comment['text'];assert await page.locator('#comment-history script').count()==0
 await page.screenshot(path=str(ROOT/f'evidence/knowledge-comments-fixture-{width}.png'),full_page=True)
 await page.get_by_role('button',name='退出登录',exact=True).click();await page.locator('#login-box').wait_for(state='visible')
 await page.goto('https://fixture.test/'+node['id'].replace('-',''));fab=page.locator('.knowledge-comment-fab');await fab.wait_for(state='visible');assert await fab.get_attribute('aria-expanded')=='false'
 url=page.url;await fab.click();dock=page.locator('.knowledge-comment-dock');await dock.wait_for(state='visible');assert page.url==url
 frame=page.frame_locator('.knowledge-comment-dock iframe');await frame.locator('#login-box').wait_for(state='visible');await frame.get_by_label('访问密码').fill('fixture-password');await frame.get_by_role('button',name='登录',exact=True).click();await frame.locator('#editor-box').wait_for(state='visible');await frame.get_by_label('评论内容').fill('底部草稿独立保存')
 await page.mouse.move(40,150);await page.mouse.wheel(0,600);await page.wait_for_timeout(150);assert await page.evaluate('scrollY')>100;assert await dock.is_visible();assert page.url==url
 await frame.get_by_label('评论内容').press('Escape');await dock.wait_for(state='detached');await fab.click();await frame.locator('#editor-box').wait_for(state='visible');assert await frame.get_by_label('评论内容').input_value()=='底部草稿独立保存'
 assert await frame.locator('#comment-history-panel').get_attribute('open') is None
 assert await page.locator('.knowledge-home-fab').get_attribute('href')=='/';assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 await page.evaluate("window.__mockViewport=new EventTarget();Object.assign(window.__mockViewport,{height:420,offsetTop:0});Object.defineProperty(window,'visualViewport',{value:window.__mockViewport,configurable:true});window.dispatchEvent(new Event('resize'))")
 box=await dock.bounding_box();assert box['y']+box['height']<=422;assert box['height']<=220
 await page.screenshot(path=str(ROOT/f'evidence/knowledge-comment-dock-{width}.png'))
 await page.evaluate("history.pushState({},'', '/10000000000040008000000000000007?p=10000000000040008000000000000008')");await fab.wait_for(state='hidden');assert await page.locator('.knowledge-comment-dock').count()==0
 await page.evaluate("history.pushState({},'', '/10000000000040008000000000000007?p="+node['id']+"')");await fab.wait_for(state='visible');assert node['title'] in await fab.get_attribute('aria-label')
 assert not errors,errors
 print(json.dumps({'width':width,'verified':['login','safe-title-and-comment-text','draft-reload','lost-response-same-id-retry','pending-reload-no-resend','done-clears-draft','logout','native-peek-retarget','inline-no-navigation','scroll-notes-with-editor','iframe-login','draft-close-reopen','escape-close','keyboard-viewport','home-link']}),flush=True)
 await context.close()
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
  try:
   for width in [390,1440]:await check(browser,width)
  finally:await browser.close()
asyncio.run(main())
