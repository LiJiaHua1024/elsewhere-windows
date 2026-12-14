import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve, dirname } from 'node:path'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const [exe, workDir, otherExe = exe] = process.argv.slice(2)
if (!exe || !workDir) throw Error('Usage: node scripts/test-windows-roundtrip.mjs <Elsewhere.exe> <scratch-directory> [second-Elsewhere.exe]')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const scratch = await mkdtemp(join(resolve(workDir), 'roundtrip-'))
console.log('Test directory:', scratch)
const title = '周末路线讨论'
const questionA = '帮我看看这张图片，周六先去哪里？'
const questionB = '收到。再看这份清单，下午去哪儿？'
const answerA = '上午先到湖边散步，沿途可以拍照。'
const answerB = '下午去看展览，记得带上清单。'
const picture = await readFile(new URL('../docs/assets/go-play-elsewhere.jpg', import.meta.url))
const note = Buffer.from('行程核对 ELW-TXT-02\n展厅开放时间：13:00 至 17:00\n')
const password = randomUUID()
const modelKey = randomUUID()
const phrase = randomUUID()
const objects = new Map()
const folders = new Set(['/dav/'])
const requests = []
const failures = []
const opened = new Set()
let cancelled = false
let seq = 0
const head = '/dav/测试/双端/sync-head.json'
const checksum = bytes => createHash('sha256').update(bytes).digest('hex')
const fixture = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    const chunks = []
    for await (const part of req) chunks.push(part)
    const body = Buffer.concat(chunks)
    const done = (code, bytes, headers = {}) => {
      requests.push(`${req.method} ${path} ${code}`)
      res.writeHead(code, headers).end(bytes)
    }
    if (path === '/v1/chat/completions') {
      assert.equal(req.method, 'POST')
      assert.equal(req.headers.authorization, 'Bearer ' + modelKey)
      const data = JSON.parse(body)
      assert.equal(data.model, 'local-test')
      const prompt = JSON.stringify(data.messages)
      const isTitle = prompt.includes('为聊天记录列表生成一个标题') || data.max_tokens === 64
      const slow = !isTitle && prompt.includes('中止测试')
      const back = prompt.includes(questionB)
      const answer = isTitle ? title : slow ? '正在生成测试内容' : back ? answerB : answerA
      if (!slow && !isTitle) {
        assert.ok(prompt.includes(questionA), 'Missing original question')
        if (back) {
          assert.ok(prompt.includes(answerA), 'Missing previous reply in second turn')
          assert.ok(prompt.includes('data:image/'), 'Missing previous image in second turn')
          assert.ok(prompt.includes('ELW-TXT-02'), 'Missing text attachment')
        } else assert.ok(prompt.includes('data:image/'), 'Missing image attachment')
      }
      requests.push(isTitle ? 'title' : slow ? 'cancel' : back ? 'turn-B' : 'turn-A')
      res.writeHead(200, {'Content-Type':'text/event-stream; charset=utf-8', 'Cache-Control':'no-cache'})
      const token = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({id:'mock-local', object:'chat.completion.chunk', model:data.model, choices:[{index:0, delta, finish_reason}]}) + '\n\n')
      token({role:'assistant',content:answer.slice(0, 6)})
      if (slow) {
        res.once('close', () => { cancelled = !res.writableEnded })
        return
      }
      await delay(isTitle ? 20 : 230)
      token({content:answer.slice(6)})
      token({}, 'stop')
      res.end('data: [DONE]\n\n')
      return
    }
    if (!path.startsWith('/dav/')) return done(404)
    if (req.headers.authorization !== 'Basic ' + Buffer.from('sample:' + password).toString('base64')) return done(401)
    if (req.method === 'MKCOL') {
      if (folders.has(path)) return done(405)
      if (!folders.has(path.slice(0,-1).split('/').slice(0,-1).join('/')+'/')) return done(409)
      folders.add(path)
      return done(201)
    }
    const item = objects.get(path)
    if (req.method === 'GET') return item ? done(200, item.body, {ETag:item.etag, 'Content-Type':'application/octet-stream'}) : done(404)
    if (req.method === 'DELETE') return done(objects.delete(path) ? 204 : 404)
    if (req.method === 'PUT') {
      if (!folders.has(path.slice(0,path.lastIndexOf('/')+1))) return done(409)
      if (req.headers['if-match'] && req.headers['if-match'] !== item?.etag) return done(412)
      if (req.headers['if-none-match'] === '*' && item) return done(412)
      if (path === head) assert.equal(item ? req.headers['if-match'] : req.headers['if-none-match'], item ? item.etag : '*')
      const etag = `"${++seq}"`
      objects.set(path, {body, etag})
      return done(item ? 204 : 201, undefined, {ETag: etag})
    }
    done(405)
  } catch (error) {
    console.error('Fixture assertion:',error.message)
    failures.push(error.message)
    res.destroy()
  }
})
fixture.listen(0,'127.0.0.1')
await once(fixture,'listening')
const origin = `http://127.0.0.1:${fixture.address().port}`
const wait = async (check, label, timeout=12000) => {
  const deadline = Date.now() + timeout
  do {
    if (await check()) return
    await delay(100)
  } while (Date.now() < deadline)
  throw Error('Timed out: ' + label)
}
const text = (p, name) => p.getByText(name,{exact:true}).first()
const role = (p, type, name) => p.getByRole(type, {name,exact:true})
const button = (p, name) => role(p,'button',name)
const tab = (p, name) => role(p,'tab',name)
const toggle = (p, name) => role(p,'switch',name)
const shot = (p, name) => p.screenshot({path:join(scratch, name + '.png'),scale:'css'})
const launch = async (profile, program = exe, first = true) => {
  const dir = join(scratch, profile)
  await mkdir(dir,{recursive:true})
  const child = spawn(resolve(program), ['--remote-debugging-port=0','--lang=zh-CN'], {
    cwd:dirname(resolve(program)), env:{...process.env,ELSEWHERE_TEST_DATA:dir}, stdio:['ignore','pipe','pipe']
  })
  const state = {child, profile}
  opened.add(state)
  let log = ''
  const collect = b => { log += String(b) }
  child.stderr.on('data',collect)
  child.stdout.on('data',collect)
  child.on('error',err=>{state.error=err})
  await wait(()=>{
    if(state.error) throw state.error
    if(child.exitCode!==null) throw Error(`Early exit ${child.exitCode.toString(16)}: ${log.slice(-400)}`)
    return log.includes('DevTools listening on ws://127.0.0.1:')
  }, 'window startup',25000)
  const ws = log.match(/ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+/)[0]
  const browser = state.browser = await chromium.connectOverCDP(ws,{timeout:12000})
  const ctx = browser.contexts()[0]
  const downloads = join(scratch,'saved-'+profile)
  await mkdir(downloads,{recursive:true})
  const cdp = await browser.newBrowserCDPSession()
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads})
  const p = state.page = ctx.pages()[0] || await ctx.waitForEvent('page',{timeout:12000})
  p.setDefaultTimeout(8500)
  p.on('pageerror',error=>failures.push(error.message))
  p.on('console',m=>{ if(m.type()==='error') failures.push(m.text().slice(0,230)) })
  p.on('crash',()=>failures.push('Window crashed'))
  await p.waitForURL('app://elsewhere/index.html')
  await p.locator('textarea[placeholder="请输入消息"]').waitFor({state:'attached'})
  assert.equal(await p.evaluate(()=>window.ElsewhereDesktop.version),'0.8.0-win.2')
  assert.equal(await p.evaluate(()=>document.querySelector('meta[name="application-version"]').content),'0.8.0-win.2')
  assert.equal(await p.evaluate(()=>window.ElsewhereDesktop.secretStatus().available),true)
  if (first) await toggle(p,'开启云同步').waitFor()
  else assert.equal(await p.locator('[role="dialog"]').count(),0)
  console.log('Window ready:',profile, await p.evaluate(()=>navigator.userAgent.match(/Electron\/[^ ]+/)?.[0]))
  return p
}
const close = async state => {
  const {page,child,browser} = state
  if(child.exitCode===null) {
    const exit = once(child,'exit').catch(()=>[])
    await page?.evaluate(()=>window.ElsewhereDesktop.close()).catch(()=>{})
    const timer = setTimeout(()=>{if(child.exitCode===null)child.kill()},6000)
    await exit
    clearTimeout(timer)
    if(child.exitCode!==0) failures.push('Exit: '+child.exitCode)
  }
  await browser?.close().catch(()=>{})
  opened.delete(state)
}
const closeDialog = async p => {
  await p.keyboard.press('Escape')
  await p.locator('[role="dialog"]').first().waitFor({state:'hidden'})
}
const setupSync = async (p, first) => {
  await toggle(p,'自动同步').click()
  assert.equal(await toggle(p,'自动同步').getAttribute('aria-checked'),'false')
  await text(p,'存储服务').click()
  await tab(p,'WebDAV').click()
  await button(p,'自定义').click()
  for (const [label,value] of [['服务器地址',origin+'/dav/'],['用户名','sample'],['应用密码',first ? 'invalid-test' : password],['同步目录','/测试/双端']]) {
    await p.getByLabel(label,{exact:true}).fill(value)
  }
  if(first) {
    await button(p,'保存').click()
    await p.getByText(/401/).first().waitFor()
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('elsewhere:cloud-sync-config-v1'))?.enabled),false)
    await p.getByLabel('应用密码',{exact:true}).fill(password)
  }
  await button(p,'测试连接').click()
  await p.getByText(/连接成功/).first().waitFor()
  await button(p,'保存').click()
  if(first) {
    await button(p,'立即同步').waitFor()
    await text(p,'端到端加密').click()
    await p.getByLabel('同步口令（至少 8 位）',{exact:true}).fill(phrase)
    await p.getByLabel('确认口令',{exact:true}).fill(phrase)
    await button(p,'启用端到端加密').click()
    await text(p,'已开启').waitFor({timeout:30000})
    assert.ok(JSON.parse(objects.get(head).body).vaultKey)
  } else {
    await text(p,'检测到已加密的云端数据').waitFor()
    await p.getByLabel('同步口令',{exact:true}).fill(phrase)
    await button(p,'解锁并同步').click()
    await button(p,'立即同步').waitFor({timeout:30000})
    await text(p,'刚刚完成').waitFor()
  }
  console.log(first ? 'Rejected invalid service; verified WebDAV & enabled encryption' : 'Restored encrypted vault on independent profile')
}
const model = async p => {
  await tab(p,'模型服务').click()
  await button(p,'+ 添加').click()
  await p.getByPlaceholder('如 OpenAI Compatible').fill('本地验证')
  await p.getByPlaceholder('https://api.example.com/v1').fill(origin+'/v1')
  await p.getByPlaceholder('sk-...').fill(modelKey)
  await button(p,'保存').click()
  await text(p,'管理模型').click()
  await button(p,'+ 手动添加模型 ID').click()
  await p.getByLabel('模型 ID',{exact:true}).fill('local-test')
  await button(p,'添加并启用').click()
  await button(p,'添加并启用').waitFor({state:'hidden'})
  await closeDialog(p)
  await text(p,'local-test').waitFor()
}
const send = async (p, msg, file, answer) => {
  const box = p.locator('main textarea[placeholder="请输入消息"]')
  await box.fill(msg)
  if(file) await p.locator('main input[type="file"][multiple]').setInputFiles(file)
  await p.locator('main [aria-label="发送"][aria-disabled="false"]').waitFor()
  if(msg===questionB) await box.press('Enter')
  else await button(p,'发送').click()
  await p.locator('main').getByText(answer,{exact:false}).first().waitFor({timeout:14000})
  if(file) await button(p,'停止').waitFor({state:'hidden'})
  console.log('Received:',answer)
}
const readDb = p=>p.evaluate(async()=>{
  const get = req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error)})
  const db=await get(indexedDB.open('chat-demo'))
  const tx=db.transaction(['sessions','files'])
  const [sessions,files]=await Promise.all(['sessions','files'].map(n=>get(tx.objectStore(n).getAll())))
  db.close()
  const hashes=await Promise.all(files.map(async f=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.blob.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('')))
  const byId = new Map(files.map((file, i)=>[file.id,hashes[i]]))
  return {hashes:hashes.sort(),sessions:sessions.map(s=>({id:s.id,title:s.title, n:s.messages.length,roles:s.messages.map(m=>m.role),status:s.messages.at(-1)?.status,
    turns:s.messages.map(m=>({id:m.id, parent:m.parentId, text:m.role==='user'?m.content:m.blocks.filter(x=>x.type==='text').map(x=>x.text).join(''), attachments:(m.files??[]).map(f=>[f.name,byId.get(f.id)])}))})),
    prefs:localStorage.getItem('elsewhere:show-usage-in-chat'),device:JSON.parse(localStorage.getItem('elsewhere:cloud-sync-config-v1')).deviceId}
})
const checkDownload = async (p, profile, name, bytes) => {
  const panel = role(p,'dialog',name)
  await panel.waitFor()
  if(name.endsWith('.txt')) await panel.getByText(/ELW-TXT-02/).waitFor()
  else await panel.locator('img').evaluate(img=>img.decode())
  await shot(p,'attachment-'+profile)
  const link = panel.getByRole('link',{name:'保存到电脑'})
  assert.equal(await link.getAttribute('download'),name)
  await link.click()
  const dest = join(scratch,'saved-'+profile,name)
  await wait(async()=> (await readFile(dest).catch(()=>null))?.equals(bytes), 'saved file '+name)
  await closeDialog(p)
  console.log('Original bytes verified after saving',name)
}
const syncNow = async p=>{
  const n = requests.length
  await button(p,'立即同步手机记录').or(button(p,'等待首次同步')).first().click()
  await wait(async()=>requests.length>n && await button(p,'立即同步手机记录').isVisible(),'manual sync')
}
const checkVault = () => {
  const wire = JSON.parse(objects.get(head).body)
  assert.equal(wire.version,2)
  assert.equal(wire.vaultKey.wrap.alg,'xchacha20-poly1305')
  assert.ok([...objects.keys()].some(p=>p.endsWith('/settings.enc')))
  assert.ok([...objects.keys()].some(p=>p.endsWith('/secrets.enc')))
  for(const [path,{body}] of objects) {
    if(path!==head) assert.equal(body.subarray(0,4).toString(),'ELW1')
    for(const value of [password,phrase,modelKey,questionA,questionB,answerA,answerB,'ELW-TXT-02']) assert.ok(!body.includes(value))
  }
}
try {
  const a = await launch('A')
  await shot(a,'first')
  await setupSync(a,true)
  await tab(a,'通用设置').click()
  await toggle(a,'对话内显示轻量用量').click()
  await model(a)
  await send(a,questionA,{name:'周末.jpg',mimeType:'image/jpeg',buffer:picture},answerA)
  await text(a,title).waitFor()
  await text(a,title).click({button:'right'})
  await text(a,'置顶').click()
  await text(a,'置顶').waitFor()
  await a.keyboard.press('Control+f')
  await a.locator('input[type=search]').fill('周六')
  await a.locator('button').filter({hasText:'周六'}).first().waitFor()
  await a.keyboard.press('Control+n')
  await a.locator('input[type=search]').waitFor({state:'hidden'})
  await text(a,title).click()
  await syncNow(a)
  const first = await readDb(a)
  console.log('A first round:',first)
  assert.equal(first.sessions[0].n,2)
  assert.equal(first.prefs,'false')
  assert.deepEqual(first.hashes,[checksum(picture)])
  checkVault()
  await shot(a,'chat-a')
  await close([...opened][0])
  const b = await launch('B',otherExe)
  await setupSync(b,false)
  await shot(b,'sync-b')
  await closeDialog(b)
  await text(b,'置顶').waitFor()
  await text(b,title).click()
  await text(b,answerA).waitFor()
  await text(b,'local-test').waitFor()
  const pulled = await readDb(b)
  assert.notEqual(pulled.device,first.device)
  assert.equal(pulled.prefs,'false')
  assert.deepEqual(pulled.hashes,first.hashes)
  assert.deepEqual(pulled.sessions,first.sessions)
  await b.waitForFunction(()=>[...document.querySelectorAll('main img')].some(img=>img.complete && img.naturalWidth>0 && img.src.startsWith('blob:')),null,{timeout:10000})
  await b.getByAltText('周末.jpg').click()
  await checkDownload(b,'B','周末.jpg',picture)
  await b.keyboard.press('Control+,')
  assert.equal(await toggle(b,'对话内显示轻量用量').getAttribute('aria-checked'),'false')
  await toggle(b,'对话内显示轻量用量').click()
  await closeDialog(b)
  await send(b,questionB,{name:'行程清单.txt',mimeType:'text/plain',buffer:note},answerB)
  await syncNow(b)
  const second = await readDb(b)
  assert.equal(second.sessions.length,1)
  assert.deepEqual(second.sessions[0].roles,['user','assistant','user','assistant'])
  assert.deepEqual(second.hashes,[checksum(picture),checksum(note)].sort())
  assert.equal(second.prefs,'true')
  checkVault()
  await shot(b,'chat-b')
  await close([...opened][0])
  const a2 = await launch('A',exe,false)
  await text(a2,title).click()
  await text(a2,answerA).waitFor()
  assert.deepEqual(await readDb(a2),first)
  await syncNow(a2)
  await text(a2,answerB).waitFor()
  const returned = await readDb(a2)
  assert.deepEqual(returned,{...second,device:first.device})
  const turns = returned.sessions[0].turns
  assert.deepEqual(turns.map(m=>m.text),[questionA,answerA,questionB,answerB])
  assert.deepEqual(turns.map(m=>m.attachments),[[['周末.jpg',checksum(picture)]],[],[['行程清单.txt',checksum(note)]],[]])
  await a2.getByRole('button',{name:/行程清单\.txt/}).click()
  await checkDownload(a2,'A','行程清单.txt',note)
  await a2.locator('button[aria-label^="当前对话上下文占用"]').waitFor()
  await a2.keyboard.press('Control+,')
  assert.equal(await toggle(a2,'对话内显示轻量用量').getAttribute('aria-checked'),'true')
  await role(a2,'radio','深色').click()
  await a2.locator('body.dark[data-ds-dark-theme="dark"]').waitFor({state:'attached'})
  await role(a2,'radio','深色').waitFor()
  assert.equal(await role(a2,'radio','深色').getAttribute('aria-checked'),'true')
  await a2.keyboard.press('Control+Shift+s')
  await button(a2,'立即同步').waitFor()
  await shot(a2,'sync-a')
  await closeDialog(a2)
  await a2.keyboard.press('Control+f')
  await a2.locator('input[type=search]').fill('下午去哪儿')
  await a2.locator('button').filter({hasText:'下午去哪儿'}).first().click()
  await a2.locator('input[type=search]').waitFor({state:'hidden'})
  await shot(a2,'returned')
  await send(a2,'中止测试',null,'正在生成测试')
  await button(a2,'停止').click()
  await wait(()=>cancelled,'server connection cancelled')
  await wait(async()=> (await readDb(a2)).sessions[0]?.status==='stopped','cancel saved')
  assert.equal(requests.filter(x=>x==='turn-A').length,1)
  assert.equal(requests.filter(x=>x==='turn-B').length,1)
  for(const profile of ['A','B']) {
    const disk=await readFile(join(scratch,profile,'credentials.dpapi'))
    assert.ok(!disk.includes(password) && !disk.includes(modelKey))
  }
  await close([...opened][0])
  assert.deepEqual(failures,[])
  console.log('PASS: 2 encrypted WebDAV profiles, 3 launches, 2 turns, picture + text SHA256, settings, pin, search, restart, stop, no renderer errors.',requests.length,'fixture requests')
} catch(error) {
  for(const {page} of opened) if(page && !page.isClosed()) {
    console.log('UI:',await page.locator('body').innerText({timeout:2000}).catch(()=>''))
    await shot(page,'failure').catch(()=>{})
  }
  console.error('Recent requests:',requests.slice(-13),'Errors:',failures)
  throw error
} finally {
  for(const state of opened) await close(state)
  fixture.closeAllConnections()
  fixture.close()
  await writeFile(join(scratch,'requests.json'),JSON.stringify(requests,null,2))
}
