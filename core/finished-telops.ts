import {z} from 'zod';
import type {ReelData} from '../shared/schema/cuts';
import {stripTelopMarks} from '../shared/telop-text';
import {cutRanges, telopGroupsOf} from '../shared/timeline';

export const FinishedTelopSchema = z.object({from: z.number(), to: z.number(), kind: z.string(), text: z.string()});
type FinishedTelop = z.infer<typeof FinishedTelopSchema>;

export const finishedTelops = (data: ReelData): FinishedTelop[] => {
  const rows: FinishedTelop[] = [];
  const add = (from: number, to: number, kind: string, text?: string) => {
    const plain = text && stripTelopMarks(text).trim();
    if (plain && to > from) rows.push({from, to, kind, text: plain});
  };
  const {fps} = data;
  // The render suppresses the main telop on ending cards.
  const main = telopGroupsOf({...data, cuts: data.cuts.map(cut => cut.endCard?.title ? {...cut, main: undefined} : cut)});
  for (const group of main) add(group.from, group.from + group.dur, 'メイン', group.def.text);
  const ranges = cutRanges(data);
  for (const {from, dur, index} of ranges) {
    const cut = data.cuts[index];
    const rate = cut.playbackRate ?? 1;
    for (const sub of cut.subs ?? []) {
      const offset = Math.max(0, Math.round((sub.startSec - cut.inSec) / rate * fps));
      const length = Math.max(1, Math.round((sub.endSec - sub.startSec) / rate * fps));
      add(from + offset, from + Math.min(dur, offset + length), '字幕', sub.text);
    }
    add(from, from + dur, '価格', cut.price?.text);
    add(from, from + dur, 'バッジ', cut.badge);
    if (cut.endCard?.title) add(from, from + dur, 'エンドカード', [cut.endCard.title, cut.endCard.sub].filter(Boolean).join('\n'));
  }
  const cutEnds = ranges.at(-1);
  if (cutEnds) add(0, cutEnds.from + cutEnds.dur, '常駐テロップ', data.tate?.text);
  return rows.sort((a, b) => a.from - b.from);
};

export const withoutVideoTelops = (data: ReelData): ReelData => {
  const {tate: _tate, ...rest} = data;
  const cuts = data.cuts.map(({main: _main, subs: _subs, price: _price, badge: _badge, endCard: _endCard, ...cut}) => cut);
  return {...rest, cuts};
};

export const hasVideoTelops = (data: ReelData): boolean => Boolean(data.tate || data.cuts.some(cut =>
  cut.main || cut.subs?.length || cut.price || cut.badge || cut.endCard?.title));
