// Remotion Player でテロップ付きプレビュー。エンジン（hiro マスター）を alias 経由で import し、フォント読込後にマウントする。
import React, {forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {Player, type PlayerRef} from '@remotion/player';
import type {ReelData} from '@shared/schema';
import {calcTotalFrames} from '@shared/timeline';
import {usePrefetchedClips} from '../hooks/usePrefetchedClips';

export type PreviewHandle = {
  seekTo: (frame: number) => void;
  pause: () => void;
  play: () => void;
  toggle: () => void;
  isPlaying: () => boolean;
  getCurrentFrame: () => number;
  /** 素材の音の音量（0〜1）。プレビューに声を重ねるとき環境音として下げる */
  setVolume: (v: number) => void;
};

type Props = {
  cuts: ReelData;
  /**
   * 素材 URL の先頭（`/p/<slug>/<mode>`）。エンジンの staticFile() がここを頭に付ける。
   * タブごとに違う案件を開けるようにするため、素材の場所は必ず案件つきの URL で指す。
   */
  mediaBase: string | null;
  width?: number;
  loop?: boolean;
  /** Player 自身の操作バー（音量・全画面）。編集画面は自前のトランスポートを使うので消せる */
  controls?: boolean;
  onFrame?: (frame: number) => void;
  onPlayState?: (playing: boolean) => void;
};

type Engine = {GourmetReel: React.ComponentType<ReelData>};
let enginePromise: Promise<Engine> | null = null;
const loadEngine = () => (enginePromise ??= import('@engine/GourmetReel') as unknown as Promise<Engine>);

/**
 * Remotion の staticFile() が読む先頭パス。window 直下のグローバルなので 1 タブ 1 案件が前提
 * （タブごとに案件を分けているのでこれで足りる）。Player をマウントする前に入れておく。
 */
const setStaticBase = (base: string | null) => {
  (window as Window & {remotion_staticBase?: string}).remotion_staticBase = base ?? '';
};

export const Preview = memo(forwardRef<PreviewHandle, Props>(({cuts, mediaBase, width = 360, loop = false, controls = true, onFrame, onPlayState}, ref) => {
  setStaticBase(mediaBase);
  const [Comp, setComp] = useState<React.ComponentType<ReelData> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const player = useRef<PlayerRef>(null);
  const callbacks = useRef({onFrame, onPlayState});
  callbacks.current = {onFrame, onPlayState};

  useEffect(() => {
    let alive = true;
    loadEngine()
      .then(async (m) => {
        try {
          await (document as Document & {fonts?: {ready: Promise<unknown>}}).fonts?.ready;
        } catch {
          /* フォント読込失敗は明朝フォールバックで続行 */
        }
        if (alive) setComp(() => m.GourmetReel);
      })
      .catch((e) => alive && setErr(String(e)));
    return () => {
      alive = false;
    };
  }, []);

  useImperativeHandle(ref, () => ({
    seekTo: (f) => player.current?.seekTo(f),
    pause: () => player.current?.pause(),
    play: () => player.current?.play(),
    toggle: () => {
      const p = player.current;
      if (!p) return;
      if (p.isPlaying()) p.pause();
      else p.play();
    },
    isPlaying: () => player.current?.isPlaying() ?? false,
    getCurrentFrame: () => player.current?.getCurrentFrame() ?? 0,
    setVolume: (v) => player.current?.setVolume(Math.max(0, Math.min(1, v))),
  }));

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const onF = (e: {detail: {frame: number}}) => callbacks.current.onFrame?.(e.detail.frame);
    const onPlay = () => callbacks.current.onPlayState?.(true);
    const onPause = () => callbacks.current.onPlayState?.(false);
    p.addEventListener('frameupdate', onF);
    p.addEventListener('play', onPlay);
    p.addEventListener('pause', onPause);
    p.addEventListener('ended', onPause);
    return () => {
      p.removeEventListener('frameupdate', onF);
      p.removeEventListener('play', onPlay);
      p.removeEventListener('pause', onPause);
      p.removeEventListener('ended', onPause);
    };
  }, [Comp, mediaBase]);

  const duration = useMemo(() => Math.max(1, calcTotalFrames(cuts)), [cuts]);
  // 回線越しで開いているときは、カットの軽量動画を先に読み込む（しないと数カット目から黒くなる）
  const clipSrcs = useMemo(() => cuts.cuts.map((c) => c.src), [cuts]);
  const prefetching = usePrefetchedClips(clipSrcs, mediaBase);
  useEffect(() => {
    const p = player.current;
    if (p && p.getCurrentFrame() >= duration) p.seekTo(Math.max(0, duration - 1));
  }, [duration]);

  const h = Math.round((width * 16) / 9);
  if (err) return <div className="preview-err">エンジンの読込に失敗: {err}</div>;
  if (!mediaBase) return <div className="preview-loading" style={{width, height: h}}>案件が開かれていません</div>;
  if (!Comp) return <div className="preview-loading" style={{width, height: h}}>エンジンとフォントを読込中…</div>;
  return (
    <>
    <Player
      ref={player}
      component={Comp}
      inputProps={cuts}
      durationInFrames={duration}
      fps={cuts.fps}
      compositionWidth={1080}
      compositionHeight={1920}
      style={{width, height: h, background: '#000'}}
      controls={controls}
      loop={loop}
      clickToPlay={false}
      showVolumeControls
      acknowledgeRemotionLicense
      errorFallback={({error}) => <div className="preview-err">再生エラー: {error.message}（HEVC 素材ならプロキシ生成を）</div>}
    />
    {prefetching && prefetching.done < prefetching.total && (
      <div className="preview-prefetch" role="status">
        映像を読み込み中 {prefetching.done}/{prefetching.total}
      </div>
    )}
    </>
  );
}));
Preview.displayName = 'Preview';
