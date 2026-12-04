import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { PickNode, SelectorHost } from './selector.js';

/** Selector inference over a cheerio document: the same rules the in-page picker uses, for tests and saved pages. */
export class CheerioPickNode implements PickNode {
  constructor(readonly $: CheerioAPI, readonly el: Element) {}

  get tag(): string {
    return this.el.tagName;
  }

  get id(): string | null {
    return this.el.attribs.id ?? null;
  }

  get classes(): string[] {
    return (this.el.attribs.class ?? '').split(/\s+/).filter(Boolean);
  }

  attr(name: string): string | null {
    return this.el.attribs[name] ?? null;
  }

  parent(): CheerioPickNode | null {
    const p = this.el.parent;
    return p && isElement(p) ? new CheerioPickNode(this.$, p) : null;
  }

  indexOfType(): number {
    let i = 1;
    for (let s = this.el.prev; s; s = s.prev) if (isElement(s) && s.tagName === this.el.tagName) i++;
    return i;
  }

  children(): CheerioPickNode[] {
    return this.el.children.filter(isElement).map((c) => new CheerioPickNode(this.$, c));
  }

  is(other: PickNode): boolean {
    return other instanceof CheerioPickNode && other.el === this.el;
  }
}

function isElement(n: AnyNode): n is Element {
  return n.type === 'tag' || n.type === 'script' || n.type === 'style';
}

export function cheerioHost($: CheerioAPI): SelectorHost<CheerioPickNode> {
  return {
    query: (selector) => $(selector).toArray().filter(isElement).map((el) => new CheerioPickNode($, el)),
  };
}

/** The first element matching `selector`, as a pick node (test helper: "the user clicked this"). */
export function nodeFor($: CheerioAPI, selector: string): CheerioPickNode | null {
  const el = $(selector).toArray().find(isElement);
  return el ? new CheerioPickNode($, el) : null;
}
