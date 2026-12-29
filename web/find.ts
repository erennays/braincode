/** Lowercases without accents. Every UTF-16 unit keeps its place, so offsets still fit the original text. */
export function foldUnits(text: string) {
  let folded = "";
  for (let i = 0; i < text.length; i++) {
    const unit = text[i];
    folded += unit < "\x80" ? unit.toLowerCase() : unit === "ı" ? "i" : (unit.normalize("NFD")[0] ?? unit).toLowerCase()[0];
  }
  return folded;
}

export function positions(text: string, query: string, limit = 1000) {
  const needle = foldUnits(query);
  const found: number[] = [];
  if (!needle.trim()) return found;
  const haystack = foldUnits(text);
  for (let at = haystack.indexOf(needle); at >= 0 && found.length < limit; at = haystack.indexOf(needle, at + needle.length)) found.push(at);
  return found;
}

const blocks = "p, li, td, th, pre, h1, h2, h3, h4, h5, h6, blockquote, div, article";

/** Matches in the visible messages, including those that cross bold text or links. */
export function findRanges(root: Element, query: string) {
  const nodes: { node: Text; at: number }[] = [];
  let text = "";
  let previous: Element | null | undefined;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, node => {
    if (node instanceof Text) return NodeFilter.FILTER_ACCEPT;
    const element = node as Element;
    return element.matches(".history-actions, .reply-actions, .table-tools, dialog, svg, button, [hidden]")
      || (element.checkVisibility && !element.checkVisibility() && getComputedStyle(element).display === "none")
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  });
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const block = node.parentElement?.closest(blocks);
    if (block !== previous) text += "\n";
    previous = block;
    nodes.push({ node, at: text.length });
    text += node.data;
  }
  let first = 0;
  return positions(text, query).map(start => {
    const end = start + query.length;
    while (nodes[first + 1] && nodes[first + 1].at <= start) first++;
    let last = first;
    while (nodes[last + 1] && nodes[last + 1].at < end) last++;
    const range = document.createRange();
    range.setStart(nodes[first].node, start - nodes[first].at);
    range.setEnd(nodes[last].node, end - nodes[last].at);
    return range;
  });
}
