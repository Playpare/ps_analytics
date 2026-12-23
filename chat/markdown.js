/* A copy of MCP/app/ui/markdown.js. Keep the two the same. */
/** Turns Claude's Markdown into plain data. The page builds text nodes from it, so nothing in an answer can become live HTML. */
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/, HEAD = /^(#{1,6})\s+(.*)$/, ITEM = /^(\s*)(?:[-*+•]|(\d+)[.)])\s+(.*)$/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => inline(c.trim().replace(/\\\|/g, '|')));

export function inline(text) {
  const out = [], re = /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])|(?<!\w)_([^_\s][^_]*?)_(?!\w)|!?\[([^\]]*)\]\([^)]*\)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    if (m[1]) out.push({ code: m[1] });
    else if (m[2] ?? m[3]) out.push({ bold: inline(m[2] ?? m[3]) });
    else if (m[4] ?? m[5]) out.push({ italic: inline(m[4] ?? m[5]) });
    else out.push({ text: m[6] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

export function parse(source) {
  const lines = source.replace(/\r/g, '').split('\n'), blocks = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\s*```/.test(line)) {
      const body = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]);
      i++;
      blocks.push({ type: 'code', text: body.join('\n') });
      continue;
    }
    const head = HEAD.exec(line);
    if (head) { blocks.push({ type: 'heading', content: inline(head[2]) }); i++; continue; }
    if (line.includes('|') && DIVIDER.test(lines[i + 1] ?? '') && lines[i + 1].includes('-')) {
      const table = { type: 'table', head: cells(line), rows: [] };
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) table.rows.push(cells(lines[i]));
      blocks.push(table);
      continue;
    }
    if (RULE.test(line)) { i++; continue; }
    if (ITEM.test(line)) {
      const list = { type: 'list', ordered: ITEM.exec(line)[2] !== undefined, items: [] };
      for (; i < lines.length; i++) {
        const m = ITEM.exec(lines[i]);
        if (m) list.items.push({ level: Math.min(2, Math.floor(m[1].length / 2)), text: m[3] });
        else if (/^\s+\S/.test(lines[i])) list.items.at(-1).text += ' ' + lines[i].trim();
        else break;
      }
      list.items = list.items.map(x => ({ level: x.level, content: inline(x.text) }));
      blocks.push(list);
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() && !HEAD.test(lines[i]) && !ITEM.test(lines[i]) && !/^\s*```/.test(lines[i]); i++) {
      if (para.length && lines[i].includes('|') && DIVIDER.test(lines[i + 1] ?? '')) break;
      para.push(lines[i].trim().replace(/^>\s?/, ''));
    }
    blocks.push({ type: 'paragraph', content: inline(para.join(' ')) });
  }
  return blocks;
}
