import { createRequire } from 'node:module'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Usage: node build.mjs <isolated npm build directory>. The lock is supplied alongside this file.
const output = dirname(fileURLToPath(import.meta.url))
const work = resolve(process.argv[2] || '.')
const requireBuild = createRequire(join(work, 'package.json'))
const esbuild = requireBuild('esbuild')
const lock = JSON.parse(await readFile(join(work, 'package-lock.json'), 'utf8'))
const entry = await readFile(join(output, 'entry.mjs'), 'utf8')
const result = await esbuild.build({
  stdin: { contents: entry, resolveDir: work, sourcefile: 'entry.mjs', loader: 'js' },
  absWorkingDir: work, bundle: true, platform: 'node', format: 'esm', target: 'node22',
  keepNames: true, legalComments: 'inline', metafile: true, outfile: join(output, 'runtime.mjs'),
  plugins: [{
    name: 'resolve-bundled-llm-version',
    setup(build) {
      build.onLoad({ filter: /dsh-llm[\\/]lib[\\/]index\.js$/ }, async ({ path }) => {
        const text = await readFile(path, 'utf8')
        const version = lock.packages['node_modules/@deepseek-ai/dsh-llm'].version
        const lookup = 'createRequire(import.meta.url)("../package.json")'
        if (!text.includes(lookup)) throw new Error('Upstream version lookup changed')
        return { contents: text.replace(lookup, JSON.stringify({ version })), loader: 'js' }
      })
    },
  }],
})
const inputs = Object.keys(result.metafile.inputs)
const notices = []
for (const [dir, pkg] of Object.entries(lock.packages)) {
  if (!dir || !inputs.some(file => file.startsWith(dir + '/'))) continue
  const names = await readdir(join(work, dir))
  const license = names.find(name => /^licen[cs]e(?:\.md|\.txt)?$/i.test(name))
  if (!license) throw new Error('Missing license of ' + dir)
  notices.push(dir.slice('node_modules/'.length) + '@' + pkg.version + '\n' +
    (await readFile(join(work, dir, license), 'utf8')).trim())
}
await writeFile(join(output, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n----------------------------------------\n\n') + '\n')
