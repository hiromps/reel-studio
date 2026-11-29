import React from 'react';
import {AbsoluteFill, OffthreadVideo, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {zoomStyle, type Zoom} from './zoom';
import {colorFilter, type ColorAdjustments} from './color';
import {BadgeTelop, badgeLines, EndCard, MainTelop, PriceTelop, TateTelop, TelopFont, resolveTelopStyle} from './telops';
import type {EndCardDef, TelopStyle, ThemeName} from './telops';

export type MainTelopDef = {
  text: string;
  highlight?: string;
  highlightColor?: 'yellow' | 'red';
  // vertical(既定)=縦書き・画面中央 / horizontal=横書き・上部（人物・会話シーン用）
  // 下部配置は存在しない（禁止仕様）
  orientation?: 'vertical' | 'horizontal';
  /** このテロップだけの文字の大きさ（px・1080×1920 基準）。省略＝動画全体の telopStyle.size */
  size?: number;
};

export type PriceTelopDef = {
  text: string;
  side?: 'left' | 'right' | 'center';
};

/**
 * 画面内の切り出し（アスペクト比は変えない）。
 * 映像は常に 9:16 の画面いっぱいに出る（objectFit: cover）。ここで決めるのは
 * **その中のどこを、どれだけ寄って見せるか**だけなので、比率は崩れない。
 *   zoom … 1 = そのまま。2 なら 2 倍に寄る（画の面積は 1/4 になる）
 *   x, y … 寄る中心。0〜1 の割合（0.5, 0.5 = 真ん中）。この点が動かないまま拡大する
 * 省略時は zoom 1・中央＝これまでとまったく同じ見え方。
 */
export type Crop = {
  zoom?: number;
  x?: number;
  y?: number;
};

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5);

/** 切り出しの上限。素材より大きく引き伸ばすと目に見えて粗くなる */
export const MAX_CROP_ZOOM = 3;

/**
 * 切り出しを映像に当てるスタイル。**エンジン（レンダー）と画面（プレビュー・編集）で
 * 同じ関数を使う**ので、編集中に見えているものがそのまま書き出される。
 */
export const cropStyle = (crop?: Crop): React.CSSProperties => {
  const zoom = Math.max(1, Math.min(MAX_CROP_ZOOM, Number.isFinite(crop?.zoom) ? (crop?.zoom as number) : 1));
  const x = clamp01(crop?.x ?? 0.5);
  const y = clamp01(crop?.y ?? 0.5);
  return {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    // 素材の比率が 9:16 と違うとき、どこを残すか
    objectPosition: `${(x * 100).toFixed(3)}% ${(y * 100).toFixed(3)}%`,
    // 寄る。指定した点を動かさないまま拡大する
    transform: zoom === 1 ? undefined : `scale(${zoom.toFixed(4)})`,
    transformOrigin: `${(x * 100).toFixed(3)}% ${(y * 100).toFixed(3)}%`,
  };
};

// 会話クリップ用の発話同期字幕。startSec/endSecは素材内の絶対秒（inSecと同じ時間軸）
export type SubDef = MainTelopDef & {
  startSec: number;
  endSec: number;
};

export type Cut = {
  src: string; // public/ からの相対パス（例: "uploads/kouraku/IMG_0001.mp4"）
  inSec: number;
  outSec: number;
  playbackRate?: number; // 会話クリップでは使わない（声のピッチが変わる）。2 倍超は早送り（0.5 超〜8 まで）で、元の音は無音にする
  crop?: Crop; // 画面内の切り出し（省略時は中央・そのまま）
  zoom?: Zoom;
  color?: ColorAdjustments;
  main?: MainTelopDef;
  price?: PriceTelopDef;
  badge?: string; // ランキング・まとめ型用（例: "第3位", "①幸楽"）。カット頭にポップイン
  subs?: SubDef[]; // 会話クリップ専用。mainと併用しない
  // 最終カード（黒背景に店名ピン＋一言）。このカットのメインテロップは出さない
  endCard?: EndCardDef;
};

export type ReelData = {
  fps: number;
  theme?: ThemeName; // pop(既定) | bold | human | stylish | azu
  // テロップのフォント。public/fonts/ の中のファイル名（例 "MyFont.otf"）。
  // 省略＝同梱の明朝（Noto Serif JP Bold）。Reel Studio の Settings で取り込んだものが配られる
  font?: string;
  // 店名・エリアの常駐縦書きテロップ。基本は入れない（省略時は非表示）。
  // エリア訴求は冒頭フックのテロップとキャプション1行目で行う
  tate?: {text: string; outlineColor: string};
  // バッジ下地の不透明度（0〜1）。省略時はエンジン既定。Reel Studio の Timeline から調整できる
  badgeOpacity?: number;
  // テロップの見た目（向き・高さ・大きさ・書体・フチ・影・赤タグ・大きい数字）。省略項目はテーマの既定
  telopStyle?: TelopStyle;
  cuts: Cut[];
};

// カット尺（フレーム数）。倍速時は実時間が縮む
export const cutFrames = (c: Cut, fps: number): number =>
  Math.max(1, Math.round(((c.outSec - c.inSec) / (c.playbackRate ?? 1)) * fps));

export const calcTotalFrames = (data: ReelData): number =>
  data.cuts.reduce((sum, c) => sum + cutFrames(c, data.fps), 0);

// Sequence内のローカルフレームで計算。既存の静的cropの外側で映像全体をズームする。
const CutVideo: React.FC<{cut: Cut; fps: number; frames: number}> = ({cut, fps, frames}) => {
  const frame = useCurrentFrame();
  const video = <OffthreadVideo src={staticFile(cut.src)} startFrom={Math.round(cut.inSec * fps)} playbackRate={cut.playbackRate ?? 1} muted={(cut.playbackRate ?? 1) > 2} style={{...cropStyle(cut.crop), filter: colorFilter(cut.color)}} />;
  if (!cut.zoom || cut.zoom.mode === 'none') return <AbsoluteFill style={{overflow: 'hidden'}}>{video}</AbsoluteFill>;
  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      <AbsoluteFill style={zoomStyle(cut.zoom, frame, frames)}>
        <AbsoluteFill style={{overflow: 'hidden'}}>{video}</AbsoluteFill>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const GourmetReel: React.FC<ReelData> = (data) => {
  const theme = data.theme ?? 'pop';
  const look = resolveTelopStyle(theme, data.telopStyle);

  // 映像本体（OffthreadVideo・price/badge・subs）はカット単位のSequenceのまま
  let from = 0;
  const videoElements = data.cuts.map((cut, i) => {
    const dur = cutFrames(cut, data.fps);
    const cutFrom = from;
    from += dur;
    return (
      // プレビュー（Player）では次のカットの映像を 1 秒前から裏で読み込んでおく（premount）。
      // これが無いとカットの境目で動画要素が作り直され、読み込み待ちの間だけ黒い画面が出る。
      // 書き出し（レンダー）には影響しない
      <Sequence
        key={i}
        from={cutFrom}
        durationInFrames={dur}
        premountFor={data.fps}
        name={`cut${String(i + 1).padStart(2, '0')}`}
      >
        {/* 寄った映像が画面の外へはみ出さないよう、映像だけを切り抜き枠に入れる（テロップは外） */}
        <CutVideo cut={cut} fps={data.fps} frames={dur} />
        {/* 会話クリップ：発話に同期して字幕を切り替える（絶対秒→カット内フレームに変換） */}
        {cut.subs?.map((s, j) => {
          const rate = cut.playbackRate ?? 1;
          const subFrom = Math.max(0, Math.round(((s.startSec - cut.inSec) / rate) * data.fps));
          const subDur = Math.max(1, Math.round(((s.endSec - s.startSec) / rate) * data.fps));
          const {startSec, endSec, ...telop} = s;
          return (
            <Sequence key={`sub${j}`} from={subFrom} durationInFrames={subDur} name={`sub${j + 1}`}>
              <MainTelop theme={theme} look={look} {...telop} />
            </Sequence>
          );
        })}
        {cut.price ? <PriceTelop theme={theme} {...cut.price} /> : null}
        {cut.badge ? <BadgeTelop theme={theme} text={cut.badge} opacity={data.badgeOpacity} /> : null}
        {cut.endCard?.title ? <EndCard theme={theme} look={look} {...cut.endCard} /> : null}
      </Sequence>
    );
  });

  // メインテロップ：同一文言（text・orientation一致）で連続するカットは1つの
  // Sequenceにまとめる。カットの境目で再フェードインせず、映像だけが切り替わる。
  const telopGroups: {from: number; dur: number; def: MainTelopDef; hasBadge: boolean; badgeLineCount: number}[] = [];
  {
    let cursor = 0;
    for (const cut of data.cuts) {
      const dur = cutFrames(cut, data.fps);
      if (cut.main && !cut.subs && !cut.endCard?.title) {
        const last = telopGroups[telopGroups.length - 1];
        const continuous =
          last &&
          last.from + last.dur === cursor &&
          last.def.text === cut.main.text &&
          (last.def.orientation ?? 'vertical') === (cut.main.orientation ?? 'vertical') &&
          last.def.size === cut.main.size;
        if (continuous) {
          last.dur += dur;
          if (cut.badge) {
            last.hasBadge = true;
            last.badgeLineCount = Math.max(last.badgeLineCount, badgeLines(cut.badge).length);
          }
        } else {
          telopGroups.push({from: cursor, dur, def: cut.main, hasBadge: !!cut.badge, badgeLineCount: cut.badge ? badgeLines(cut.badge).length : 1});
        }
      }
      cursor += dur;
    }
  }

  return (
    // 自前フォント指定があれば、読み込みを待ってからテロップを描く（未指定なら同梱の明朝）
    <TelopFont file={data.font}>
      <AbsoluteFill style={{backgroundColor: 'black'}}>
        {videoElements}
        {telopGroups.map((g, i) => (
          <Sequence key={`telop${i}`} from={g.from} durationInFrames={g.dur} name={`telop${i + 1}`}>
            <MainTelop theme={theme} look={look} {...g.def} hasBadge={g.hasBadge} badgeLineCount={g.badgeLineCount} />
          </Sequence>
        ))}
        {/* 常駐縦書きテロップは tate 指定時のみ（基本は入れない） */}
        {data.tate ? <TateTelop theme={theme} text={data.tate.text} outlineColor={data.tate.outlineColor} /> : null}
      </AbsoluteFill>
    </TelopFont>
  );
};
