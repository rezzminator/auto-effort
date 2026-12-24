// A drawn tree as lines: a row joins its children, a column stacks them. `[tone]` opens a coloured run, `~` marks dim,
// `*` bold; a bordered box's width shows as `<width=… border>`.
import type { Node } from '../../plugins/thinking-harder/src/ui/meter.ts';

export function draw(node: Node | string): string[] {
  if (typeof node === 'string') return [node];
  const props = node.props;
  const children = (node.children ?? []).map(draw);
  if (node.type === 'Text') {
    const inner = children.map((c) => c.join('')).join('');
    const marked = `${props.bold ? '*' : ''}${props.dimColor ? '~' : ''}${props.color ? `[${props.color}]` : ''}${inner}`;
    return [marked];
  }
  const lines = props.flexDirection === 'row' ? [children.reduce((line, child) => line + child.join('\n'), '')] : children.flat();
  const frame = [props.borderStyle === undefined ? '' : `width=${props.width}`, props.borderStyle === undefined ? '' : 'border', props.marginBottom === undefined ? '' : 'gap'].filter(Boolean).join(' ');
  return frame === '' ? lines : [`<${frame}>`, ...lines];
}
