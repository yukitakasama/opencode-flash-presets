#!/usr/bin/env node
import { ContextConfigManager } from '../server/context-config.ts';
function usage() { console.log('opencode-flash-presets-config <status|set|restore> [options]'); console.log('  status [--json] [--workspace path]'); console.log('  set --threshold 10..95|none --keep 0..500000|none --auto on|off|clear --background on|off|clear --tool-bytes N|none --tool-lines N|none'); console.log('  restore'); }
function value(args: string[], name: string): string | undefined { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; }
function intOrNone(raw: string | undefined, min: number, max: number): number | null | undefined { if (raw === undefined) return undefined; if (raw === 'none' || raw === 'clear') return null; const n = Number(raw); if (!Number.isInteger(n) || n < min || n > max) throw new Error('无效数值 ' + raw + '（允许 ' + min + '–' + max + ' 或 none）'); return n; }
function flag(raw: string | undefined): boolean | null | undefined { if (raw === undefined) return undefined; if (raw === 'on' || raw === '1' || raw === 'true') return true; if (raw === 'off' || raw === '0' || raw === 'false') return false; if (raw === 'clear' || raw === 'inherit') return null; throw new Error('开关只能是 on、off、clear'); }
export async function main(args = process.argv.slice(2)): Promise<number> {
  const cmd = args[0]; if (!cmd || cmd === '--help' || cmd === '-h') { usage(); return 0; }
  const manager = new ContextConfigManager({ configDir: value(args, '--config-dir') });
  let result;
  if (cmd === 'status') result = await manager.read(value(args, '--workspace'));
  else if (cmd === 'restore') result = await manager.restore();
  else if (cmd === 'set') {
    const patch: any = {}; const threshold = value(args, '--threshold'); if (threshold !== undefined) patch.thresholdPercent = intOrNone(threshold, 10, 95);
    const keep = value(args, '--keep'); if (keep !== undefined) patch.keepTokens = intOrNone(keep, 0, 500000);
    for (const [name, key] of [['--auto', 'auto'], ['--background', 'background']] as const) { const v = flag(value(args, name)); if (v !== undefined) patch[key] = v; }
    const bytes = value(args, '--tool-bytes'); if (bytes !== undefined) patch.toolOutputMaxBytes = intOrNone(bytes, 256, 10485760);
    const lines = value(args, '--tool-lines'); if (lines !== undefined) patch.toolOutputMaxLines = intOrNone(lines, 1, 200000);
    if (!Object.keys(patch).length) throw new Error('set 至少需要一个字段');
    result = await manager.update(patch);
  } else { usage(); return 2; }
  if (args.includes('--json')) { console.log(JSON.stringify(result, null, 2)); return result.ok ? 0 : 1; }
  if (!result.ok) { console.error('失败 [' + result.error.code + '] ' + result.error.message + (result.error.path ? ' — ' + result.error.path : '')); return 1; }
  console.log('配置: ' + result.path); console.log('已用阈值: ' + (result.config.thresholdPercent === null ? '继承/非百分比' : result.config.thresholdPercent + '%') + '  buffer=' + String(result.config.buffer)); console.log('自动压缩: ' + String(result.config.auto) + '  后台预生成: ' + String(result.config.background) + '  keep.tokens=' + String(result.config.keepTokens)); console.log('tool_output: max_bytes=' + String(result.config.toolOutputMaxBytes) + ' max_lines=' + String(result.config.toolOutputMaxLines)); for (const w of result.warnings) console.log('提示: ' + w); return 0;
}
if (process.argv[1] && /cli-config\.(?:js|ts)$/.test(process.argv[1])) main().then(code => { process.exitCode = code; }).catch(e => { console.error(e?.message || String(e)); process.exitCode = 1; });
