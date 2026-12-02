import assert from 'node:assert/strict';
import { createHash, randomInt } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import accountFixture from '../tests/fixtures/desktop-account.cjs';
import { fixtureThesisAbstract } from './thesis-browser-qa-fixtures.mjs';

const require = createRequire(import.meta.url);
const executable = process.argv[2];
const temp = await mkdtemp(path.join(os.tmpdir(), 'yanji-thesis-experiment-'));
const workspace = path.join(temp, 'fixture-project');
const mean = randomInt(120, 240);
const observations = Buffer.from(`value\n${mean - 7}\n${mean}\n${mean + 7}\n`);
const draftMean = randomInt(360, 480);
const draftSource = Buffer.from(`trial,value\n1,${draftMean - 5}\n2,${draftMean}\n3,${draftMean + 5}\n`);
const draftTitle = '公开测量数据的初稿验收';
const draftSourceName = 'initial-observations.csv';
const draftQuery = 'synthetic measurement dataset';
const draftDoi = '10.12345/yanji.fixture';
const draftDataUrl = 'https://data.example.org/' + draftSourceName;
const draftLicense = 'https://creativecommons.org/licenses/by/4.0/';
const jobs = {
  'measure.py': { outputs:'results.csv\ntrend.png', exit:0 },
  'fail.py': { outputs:'failed.csv', exit:9 },
  'initial-measure.py': { outputs:'initial-results.csv\ninitial-trend.png', exit:0 }
};
const calls = [], errors = [];
const datasetSearches = [], datasetDownloads = [];
const holdFirstSection = Promise.withResolvers();
let heldFirstSection = false;
let app, page, account, generatedScript;

function measurementScript(input, outputs = jobs['measure.py'].outputs) {
  const [data, figure] = outputs.split('\n').map(name => JSON.stringify(name));
  return [
    'import csv, struct, zlib',
    'from pathlib import Path',
    `with open(${JSON.stringify(input)}, newline="") as source:`,
    '    values = [int(row["value"]) for row in csv.DictReader(source)]',
    'mean = sum(values) // len(values)',
    `Path(${data}).write_bytes(f"metric,value\\nmean,{mean}\\ncount,{len(values)}\\n".encode())`,
    'def chunk(tag, data):',
    '    return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data))',
    'height = 12',
    'heights = [3 + value - min(values) for value in values]',
    'pixels = b"".join(bytes([0, *(0 if height - row <= bar else 255 for bar in heights)]) for row in range(height))',
    'image = bytes.fromhex("89504e470d0a1a0a") + chunk(b"IHDR", struct.pack("!2I5B", len(values), height, 8, 0, 0, 0, 0))',
    `Path(${figure}).write_bytes(image + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b""))`,
    'print(f"measured_mean={mean}", flush=True)'
  ].join('\n');
}

function complete(response, message) {
  response.writeHead(200, { 'Content-Type':'application/json' });
  response.end(JSON.stringify({ choices:[{ index:0, message, finish_reason:message.tool_calls ? 'tool_calls' : 'stop' }] }));
}

function useTool(response, id, name, args) {
  return complete(response, { role:'assistant', content:null, tool_calls:[{
    id, type:'function', function:{ name, arguments:JSON.stringify(args) }
  }] });
}

const provider = http.createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', '*');
  response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (request.method === 'OPTIONS') return response.writeHead(204).end();
  try {
    assert.equal(request.url, '/v1/chat/completions');
    let raw = '';
    for await (const part of request) raw += part;
    const { messages, tools } = JSON.parse(raw);
    if (tools?.length) {
      assert.deepEqual(tools.map(tool => tool.function.name).sort(),
        ['command_run', 'list_files', 'propose_replace', 'propose_write', 'read_file', 'search_files']);
      const question = messages.find(message => message.role === 'user').content;
      const script = Object.keys(jobs).findLast(name => question.includes(name));
      assert.ok(script, question);
      const { outputs, exit } = jobs[script];
      const drafting = script === 'initial-measure.py';
      const inputName = drafting ? draftSourceName : 'observations.csv';
      const inputBytes = drafting ? draftSource : observations;
      const receipt = messages.findLast(message => message.role === 'tool');
      if (!receipt && !exit) {
        const [input, ...rest] = JSON.parse(question.trim().split('\n').at(-1));
        assert.deepEqual(rest, []);
        assert.equal(input.name, inputName);
        assert.match(path.posix.dirname(input.path), /^研迹实验输入-[a-zA-Z0-9]+$/);
        assert.equal(path.posix.basename(input.path), '1-' + inputName);
        assert.equal(input.hash, createHash('sha256').update(inputBytes).digest('hex'));
        assert.deepEqual(await readFile(path.join(workspace, input.path)), inputBytes);
        generatedScript = measurementScript(input.path, outputs);
        calls.push(script + ' write');
        return useTool(response, 'write-script', 'propose_write', { path:script, content:generatedScript });
      }
      if (receipt?.tool_call_id === 'write-script') {
        const result = JSON.parse(receipt.content);
        assert.equal(result.applied, true, receipt.content);
        assert.equal(path.basename(result.path), script);
        assert.equal(await readFile(path.join(workspace, script), 'utf8'), generatedScript);
        calls.push(script + ' written');
      } else if (receipt) {
        calls.push(script + ' receipt');
        const result = JSON.parse(receipt.content);
        assert.equal(result.exitCode, exit, receipt.content);
        if (!exit) assert.equal(result.stdout.trim(), 'measured_mean=' + (drafting ? draftMean : mean));
        return complete(response, { role:'assistant', content:'实验输出已经生成，可以写入论文。' });
      }
      calls.push(script + ' run');
      return useTool(response, 'run-' + script, 'command_run', { task:'script', path:script, outputPaths:outputs });
    }
    const stage = messages[0].content.match(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
    const input = JSON.parse(messages[1].content);
    let reply;
    if (stage === 'EXPERIMENT_PLACEMENT') {
      assert.ok(input.anchors.some(anchor => anchor.id === 'results-p' && anchor.chapter === 'results'));
      calls.push(input.request.includes('initial-measure.py') ? 'draft place' : 'place');
      reply = { after:'results-p' };
    } else {
      calls.push('draft ' + stage);
      if (stage === 'DIRECTIONS') reply = { questions:[] };
      else if (stage === 'EXPERIMENT_AUDIT') {
        const output = input.materials.find(material => material.name === 'initial-results.csv');
        if (output) {
          assert.equal(output.verifiedFile,true);
          assert.ok(output.table.rows.some(row => row.metric === 'mean' && row.value === String(draftMean)));
        }
        reply = {
          metrics:[{name:'样本均值',status:output ? 'supported' : 'compute',materialIds:output ? [output.id] : [],
            detail:output ? 'mean 行的 value 列记录本轮均值。' : '公开样本需要统计均值。'}],
          action:output ? 'none' : 'run', instruction:output ? '' : '读取已取得的公开表格，实算均值并保存结果和趋势图。'
        };
      }
      else if (stage === 'OUTLINE') {
        assert.equal(input.info.title, draftTitle);
        reply = { search:{ dataset:draftQuery }, sections:[
          { id:'methods', title:'程序与计算方法', role:'methods', level:1, numbered:true },
          { id:'results', title:'实验结果', role:'results', level:1, numbered:true }
        ] };
      } else if (stage === 'SELECT_EXPERIMENT_DATA') {
        assert.equal(input.candidates.length, 1);
        assert.ok(input.candidates[0].id);
        reply = { sourceId:input.candidates[0].id };
      } else if (stage === 'SECTION') {
        assert.ok(calls.includes('initial-measure.py receipt'), 'Wrote the draft before the experiment was run.');
        assert.equal(input.experiment?.status, 'ready');
        assert.ok(input.experiment.sourceIds.length);
        if (!heldFirstSection) {
          heldFirstSection = true;
          await holdFirstSection.promise;
          if (response.destroyed) return;
        }
        if (input.section.role === 'abstract') reply = fixtureThesisAbstract(input.section);
        else if (input.section.role === 'results') {
          const evidence = input.materials.find(material => material.name === 'initial-results.csv');
          assert.equal(evidence?.rows?.find(row => row.metric === 'mean')?.value, String(draftMean));
          reply = { blocks:[{ id:'p', type:'paragraph', text:`对公开样本运行程序，算得均值为 ${draftMean}。` }] };
        } else reply = { blocks:[{ id:'p', type:'paragraph', text:'使用 Python 对公开样本计算算术平均值。' }] };
      } else if (stage === 'INDEPENDENT_REVIEW') reply = { findings:[] };
      else if (stage === 'DRAFT_FIGURES') reply = { figures:[] };
      else throw Error('Unexpected writing stage: ' + stage);
    }
    return complete(response, { role:'assistant', content:JSON.stringify(reply) });
  } catch (error) {
    errors.push(error.message);
    response.writeHead(422, { 'Content-Type':'application/json' });
    response.end(JSON.stringify({ error:{ message:error.message } }));
  }
});

try {
  await mkdir(workspace);
  await writeFile(path.join(workspace, 'fail.py'), [
    'from pathlib import Path',
    'Path("failed.csv").write_bytes(b"metric,value\\nmean,99999\\n")',
    'raise SystemExit(9)'
  ].join('\n'));
  account = await accountFixture.startTestAccount();
  await new Promise((resolve, reject) => provider.once('error', reject).listen(0, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:' + provider.address().port + '/v1';
  const env = { ...process.env, YANJI_LOCAL_ACCOUNT_URL:account.url };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath:executable || require('electron'),
    args:[...(executable ? [] : ['.']), '--user-data-dir=' + path.join(temp, 'profile')], env, timeout:60000 });
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[folder] });
  }, workspace);
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  await page.exposeFunction('experimentDatasetFixture', (pathname, input) => {
    if (pathname === '/api/thesis/web-search') {
      datasetSearches.push(input);
      calls.push('dataset search');
      return { json:{ records:[{
        url:'https://doi.org/' + draftDoi, doi:draftDoi, dataUrl:draftDataUrl, title:'公开测量样本',
        provider:'DataCite', evidence:'数据集题录', excerpt:'Synthetic observations for acceptance testing.', authors:['Fixture Researcher']
      }], sources:[{ provider:'DataCite', status:'success', count:1 }] } };
    }
    assert.equal(pathname, '/api/thesis/dataset-file');
    datasetDownloads.push(input);
    calls.push('dataset download');
    return { bytes:[...draftSource], headers:{ 'Content-Type':'text/csv; charset=utf-8',
      'X-Yanji-Dataset-Filename':encodeURIComponent(draftSourceName), 'X-Yanji-Dataset-URL':encodeURIComponent(draftDataUrl),
      'X-Yanji-Dataset-License':encodeURIComponent(draftLicense)
    } };
  });
  // Electron handles its own HTTPS origin before Playwright network routes see it.
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.origin !== location.origin || options?.method !== 'POST' ||
          !['/api/thesis/web-search', '/api/thesis/dataset-file'].includes(url.pathname)) return fetch(input, options);
      options.signal?.throwIfAborted();
      const fixture = await window.experimentDatasetFixture(url.pathname, JSON.parse(options.body));
      options.signal?.throwIfAborted();
      return fixture.json ? Response.json(fixture.json) : new Response(Uint8Array.from(fixture.bytes), { headers:fixture.headers });
    };
  });
  await page.reload({ waitUntil:'domcontentloaded' });
  const skip = page.locator('dialog.welcome-intro .welcome-intro-skip');
  await skip.waitFor({ timeout:8000 }).catch(() => null);
  if (await skip.isVisible()) await skip.click();
  const login = page.locator('[data-team-form="login"]');
  await login.locator('[name=username]').fill(account.username);
  await login.locator('[name=password]').fill(account.password);
  await login.locator('[type=submit]').click();
  await page.locator('#question').waitFor();
  const id = await page.evaluate(async ({ baseUrl, userId }) => {
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'experiment-qa', name:'实验验收模型', model:'fixture', baseUrl }, 'fixture-key');
    const paper = createThesis({ title:'合成测量结果论文验收', student:'测试学生', researchScope:'off' });
    const introduction = { id:'intro', title:'绪论', role:'introduction', level:1, numbered:true };
    const results = { id:'results', title:'实验结果', role:'results', level:1, numbered:true };
    paper.stage = 'generated';
    paper.outline = [introduction, results];
    paper.drafted = [introduction.id, results.id];
    paper.doc = { type:'doc', content:[thesisHeading(introduction), thesisParagraph('背景内容。','intro-p'),
      thesisHeading(results), thesisParagraph('按原始记录报告测量结果。','results-p')] };
    await (await openThesisStore(userId)).save(paper, 0);
    await window.yanjiDesktop.chooseWorkspace({ projectId:userId + ':thesis-' + paper.id });
    return paper.id;
  }, { baseUrl, userId:account.userId });

  const read = (paperId = id, csvName = 'results.csv') => page.evaluate(async ({ id, userId, csvName }) => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { thesisTableData } = await import('/thesis-document.js');
    const store = await openThesisStore(userId);
    const { paper } = (await store.list()).find(record => record.paper.id === id);
    const objects = paper.doc.content.slice(paper.doc.content.findIndex(block => block.attrs?.thesisId === 'results-p') + 1);
    const table = objects.find(block => block.type === 'thesisTable' || block.type === 'table');
    const figure = objects.find(block => block.type === 'thesisFigure');
    const png = figure?.attrs?.assetId && await store.file(figure.attrs.assetId);
    const csvId = paper.materials.find(material => material.name === csvName)?.id;
    const csv = csvId && await store.file(csvId);
    const dataset = paper.materials.find(material => material.searchKind === 'dataset');
    const datasetFile = dataset && await store.file(dataset.id);
    return { doc:paper.doc, materials:paper.materials, stage:paper.stage, resultsTable:table && thesisTableData(table),
      initialVersion:paper.versions.find(version => version.label === '初稿')?.doc,
      dataset, datasetText:datasetFile && await datasetFile.text(),
      png:png && Array.from(new Uint8Array(await png.arrayBuffer())), csv:csv && await csv.text() };
  }, { id:paperId, csvName, userId:account.userId });

  await page.evaluate(id => location.hash = 'writing/thesis/' + id + '/dialogue', id);
  const replies = page.locator('.thesis-message:not(.is-user) .thesis-message-text');
  const submit = async question => {
    await page.getByRole('textbox', { name:'论文协作消息' }).fill(question);
    await page.getByRole('button', { name:'发送', exact:true }).click();
  };
  const approve = async (title, name) => {
    const approval = page.getByRole('dialog', { name:title });
    await approval.getByText(name).first().waitFor();
    await approval.getByRole('button', { name:'确认执行', exact:true }).click();
  };
  await page.locator('input[data-thesis-files="chat"]').setInputFiles({
    name:'observations.csv', mimeType:'text/csv', buffer:observations
  });
  await page.getByRole('button', { name:'移除observations.csv' }).waitFor();
  await submit('请根据本轮上传的 observations.csv 编写并实际运行 Python 实验脚本 measure.py，生成 results.csv 和 trend.png。请把结果表和这张图插入当前论文文稿的实验结果章。');
  await approve('确认文件更改', 'observations.csv');
  await approve('确认文件更改', 'measure.py');
  await approve('确认运行研究命令', 'measure.py');
  await replies.nth(0).waitFor({ timeout:60000 });
  assert.match(await replies.nth(0).innerText(), /已在「实验结果」插入 1 张结果表和 1 幅图/);
  const saved = await read();
  const successCalls = ['measure.py write', 'measure.py written', 'measure.py run', 'measure.py receipt', 'place'];
  assert.deepEqual(calls, successCalls);
  assert.deepEqual(saved.resultsTable?.rows, [{ metric:'mean', value:String(mean) }, { metric:'count', value:'3' }]);
  assert.equal(saved.csv, await readFile(path.join(workspace, 'results.csv'), 'utf8'));
  assert.deepEqual(Buffer.from(saved.png), await readFile(path.join(workspace, 'trend.png')));
  assert.equal(saved.doc.content[1].content[0].text, '背景内容。');

  await submit('请实际运行课题文件夹中的 fail.py 生成 failed.csv，然后用新实验结果更新当前论文文稿的实验结果章。');
  await approve('确认运行研究命令', 'fail.py');
  await replies.nth(1).waitFor({ timeout:60000 });
  assert.match(await replies.nth(1).innerText(), /文稿未写入实验结果/);
  assert.equal(await readFile(path.join(workspace, 'failed.csv'), 'utf8'), 'metric,value\nmean,99999\n');
  assert.deepEqual(calls, [...successCalls, 'fail.py run', 'fail.py receipt']);
  const failed = await read();
  assert.deepEqual(failed.doc, saved.doc);
  assert.deepEqual(failed.materials, saved.materials);
  assert.deepEqual(errors, []);
  await page.getByRole('button', { name:'论文文稿', exact:true }).click();
  await page.waitForFunction(() => document.querySelector('[data-thesis-editor] .thesis-figure-media img')?.naturalWidth === 3);
  await page.locator('[data-thesis-editor] td').getByText(String(mean), { exact:true }).waitFor();
  console.log('PASS 论文协作复制了本轮附件、编写并运行 Python，将核验过的结果表和 PNG 写入指定章节，并拒绝使用失败命令生成的文件。');

  const firstDraftCall = calls.length;
  await page.evaluate(() => { location.hash = 'writing/thesis'; });
  await page.getByRole('button', { name:'新建毕设', exact:true }).click();
  const info = page.locator('[data-thesis-form="info"]');
  await info.locator('[name="title"]').fill(draftTitle);
  await info.locator('[name="student"]').fill('测试学生');
  await info.locator('[name="requirements"]').fill('论文使用公开 CSV 数据集，报告实测样本均值和趋势。课题产物命名为 initial-measure.py、initial-results.csv 和 initial-trend.png，结果章展示数据表和图。');
  await info.locator('[name="researchScope"][type="checkbox"]').check();
  await info.getByRole('button', { name:'生成初稿', exact:true }).click();
  await page.locator('[data-thesis-form="directions"]').getByRole('button', { name:'确认并继续', exact:true }).click();
  await approve('确认文件更改', draftSourceName);
  await approve('确认文件更改', 'initial-measure.py');
  const firstSection = page.waitForRequest(request => request.url() === baseUrl + '/chat/completions' &&
    request.method() === 'POST' && request.postDataJSON()?.messages?.[0]?.content.includes('[YANJI_THESIS_SECTION]'), { timeout:60000 });
  await approve('确认运行研究命令', 'initial-measure.py');
  await firstSection;
  await page.reload({ waitUntil:'domcontentloaded' });
  holdFirstSection.resolve();
  await page.getByRole('button', { name:'继续生成初稿', exact:true }).click();
  await page.getByText(/初稿已生成，共/u).waitFor({ timeout:60000 });
  const draftId = await page.evaluate(() => location.hash.split('/')[2]);
  const draft = await read(draftId, 'initial-results.csv');
  assert.equal(draft.stage, 'generated');
  assert.deepEqual(draft.initialVersion, draft.doc);
  assert.deepEqual(draft.resultsTable?.rows, [{ metric:'mean', value:String(draftMean) }, { metric:'count', value:'3' }]);
  assert.equal(draft.csv, await readFile(path.join(workspace, 'initial-results.csv'), 'utf8'));
  assert.deepEqual(Buffer.from(draft.png), await readFile(path.join(workspace, 'initial-trend.png')));
  assert.equal(draft.datasetText, draftSource.toString());
  assert.equal(draft.dataset.bibliography.doi, draftDoi);
  assert.equal(draft.dataset.dataUrl, draftDataUrl);
  assert.equal(draft.dataset.datasetLicense, draftLicense);
  assert.equal(draft.doc.content.filter(block => block.type === 'thesisTable').length, 1);
  assert.equal(draft.doc.content.filter(block => block.type === 'thesisFigure').length, 1);
  assert.ok(draft.doc.content.some(block => block.content?.some(child =>
    child.type === 'thesisCitation' && child.attrs.refId === draft.dataset.id)));
  assert.match(JSON.stringify(draft.doc), new RegExp(`算得均值为 ${draftMean}`));
  assert.deepEqual(datasetSearches.map(({ kind, query }) => ({ kind, query })), [{ kind:'dataset', query:draftQuery }]);
  assert.deepEqual(datasetDownloads, [{ doi:draftDoi }]);
  const draftCalls = calls.slice(firstDraftCall);
  assert.equal(draftCalls.filter(stage => stage === 'initial-measure.py receipt').length, 1);
  assert.equal(draftCalls.filter(stage => stage === 'draft EXPERIMENT_AUDIT').length, 2);
  const orderedStages = ['draft OUTLINE', 'dataset search', 'dataset download', 'draft SELECT_EXPERIMENT_DATA', 'initial-measure.py write',
    'initial-measure.py written', 'initial-measure.py run', 'initial-measure.py receipt', 'draft SECTION'];
  let previous = -1;
  for (const stage of orderedStages) {
    const position = draftCalls.indexOf(stage);
    assert.ok(position > previous, `Unexpected draft order for ${stage}: ${draftCalls.join(', ')}`);
    previous = position;
  }
  await page.getByRole('button', { name:'论文文稿', exact:true }).click();
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('[data-thesis-editor] .thesis-figure-media img')?.naturalWidth === 3);
  await page.locator('[data-thesis-editor] td').getByText(String(draftMean), { exact:true }).waitFor();
  await page.getByRole('button', {name:'图表与待补',exact:true}).click();
  const auditSummary = page.locator('summary').filter({hasText:'最近一次实验指标核查'});
  await auditSummary.click();
  const metricRow = page.locator('li.thesis-review-item').filter({hasText:'样本均值'});
  assert.match(await metricRow.innerText(), /已取得依据[\s\S]*initial-results\.csv/u);
  assert.deepEqual(calls.slice(firstDraftCall), draftCalls);
  assert.deepEqual(errors, []);
  console.log('PASS 新建毕设自动检索并下载公开数据，先写并运行实际实验，刷新续写时复用核验结果，并保存含表格和原图的初稿。');
} catch (error) {
  console.error('Fixture model observations:', calls, errors);
  if (page) console.error('UI status:', (await page.locator('body').innerText().catch(() => '')).slice(-1800));
  throw error;
} finally {
  holdFirstSection.resolve();
  try { await app?.close(); }
  finally {
    provider.closeAllConnections();
    if (provider.listening) await new Promise(resolve => provider.close(resolve));
    await account?.close();
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
    await rm(temp, { recursive:true, force:true, maxRetries:5, retryDelay:150 });
  }
}
