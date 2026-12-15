#!/usr/bin/env node
/**
 * Vue2 → Vue3 API 误用静态检查（防「静默失效」）
 *
 * 为什么需要：本项目是 Vue3（manifest vueVersion=3），uni-app 只 polyfill 了 `$set`，
 * 没有 `$delete`。`this.$delete(...)` 抛 TypeError 后，同一函数里**后续所有代码都不执行**——
 * 页面 toast 照弹、数据不动，从界面完全看不出是异常。反窃电页的「删除档案失效」
 * 就这样排了 6 轮错方向。
 *
 * 用法： node scripts/check-vue3-apis.js       （只报告）
 *        npm run check:vue3                    （同上，可挂到构建前/提交前）
 * 退出码：有 error 级命中 → 1，否则 0
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['pages', 'common', 'api', 'components', 'hybrid'];
const SCAN_FILES = ['App.vue', 'App.uvue', 'main.js', 'main.uts'];
const EXT = new Set(['.vue', '.js', '.uvue', '.uts']);

const RULES = [
  {
    id: 'no-$delete',
    re: /\bthis\.\$delete\s*\(/,
    level: 'error',
    desc: 'Vue3/uni-app 无 this.$delete → 调用即抛 TypeError，函数后续代码全部不执行。改用 delete obj[key]',
  },
  {
    id: 'no-$children',
    re: /\bthis\.\$children\b|\bthis\.\$listeners\b|\bthis\.\$scopedSlots\b/,
    level: 'error',
    desc: 'Vue3 已移除该实例属性',
  },
  {
    id: 'no-instance-bus',
    re: /\bthis\.\$on\s*\(|\bthis\.\$off\s*\(|\bthis\.\$once\s*\(/,
    level: 'error',
    desc: 'Vue3 实例无事件总线 API，改用 uni.$on / uni.$off 或自建 emitter',
  },
  {
    id: 'no-beforeDestroy',
    re: /\bbeforeDestroy\s*[:(]|\bdestroyed\s*[:(]/,
    level: 'error',
    desc: 'Vue3 改名为 beforeUnmount / unmounted，旧钩子不会执行 → 清理逻辑（定时器/监听）失效',
  },
  {
    id: 'no-hook-event',
    re: /hook:beforeDestroy|hook:destroyed/,
    level: 'error',
    desc: '同 beforeDestroy，Vue3 下不会触发',
  },
  {
    id: 'no-sync',
    re: /\.sync\s*=/,
    level: 'error',
    desc: 'Vue3 移除 .sync，改用 v-model:prop',
  },
  {
    id: 'no-Vue.set',
    re: /\bVue\.(set|delete)\s*\(/,
    level: 'warn',
    desc: 'Vue3 不再导出 Vue.set / Vue.delete',
  },
  {
    id: 'no-filters',
    re: /^\s*filters\s*:/m,
    level: 'warn',
    desc: 'Vue3 移除 filters，改用 computed / method',
  },
  {
    id: 'prefer-direct-assign',
    re: /\bthis\.\$set\s*\(/,
    level: 'warn',
    desc: 'uni-app 对 $set 有 polyfill（可用）；新代码建议直接 obj[key] = v',
  },
];

// 去掉注释，避免把说明文字当成代码（保持行号不变）
function stripComments(src) {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ''));
  return noBlock.split('\n').map(line => {
    const i = line.indexOf('//');
    if (i === -1) return line;
    if (line[i - 1] === ':') return line;        // http:// 之类
    return line.slice(0, i);
  });
}

function walk(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === 'unpackage' || e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (EXT.has(path.extname(e.name))) out.push(full);
  }
}

const files = [];
for (const d of SCAN_DIRS) walk(path.join(ROOT, d), files);
for (const f of SCAN_FILES) {
  const p = path.join(ROOT, f);
  if (fs.existsSync(p)) files.push(p);
}

const hits = [];
for (const file of files) {
  let src;
  try { src = fs.readFileSync(file, 'utf8'); } catch (e) { continue; }
  const lines = stripComments(src);
  // .vue 只看 <script> 段，避免误判 template 文案
  const isVue = /\.(vue|uvue)$/.test(file);
  let inScript = !isVue;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isVue) {
      if (/<script[^>]*>/.test(line)) { inScript = true; continue; }
      if (/<\/script>/.test(line)) { inScript = false; continue; }
    }
    if (!inScript) continue;
    for (const r of RULES) {
      if (r.re.test(line)) {
        hits.push({
          file: path.relative(ROOT, file).replace(/\\/g, '/'),
          line: i + 1,
          rule: r.id,
          level: r.level,
          desc: r.desc,
          code: line.trim().slice(0, 110),
        });
      }
    }
  }
}

const errors = hits.filter(h => h.level === 'error');
const warns = hits.filter(h => h.level === 'warn');

if (!hits.length) {
  console.log(`[check:vue3] 通过 —— 扫描 ${files.length} 个文件，无 Vue2 API 误用。`);
  process.exit(0);
}

const show = (list, title) => {
  if (!list.length) return;
  console.log(`\n${title}（${list.length}）`);
  const byRule = new Map();
  for (const h of list) {
    if (!byRule.has(h.rule)) byRule.set(h.rule, []);
    byRule.get(h.rule).push(h);
  }
  for (const [rule, items] of byRule) {
    console.log(`\n  ● ${rule} — ${items[0].desc}`);
    for (const it of items) console.log(`      ${it.file}:${it.line}  ${it.code}`);
  }
};

console.log(`[check:vue3] 扫描 ${files.length} 个文件，命中 ${errors.length} 个错误 / ${warns.length} 个提示`);
show(errors, '必须修复（Vue3 下会静默失效）');
show(warns, '建议优化');
process.exit(errors.length ? 1 : 0);
