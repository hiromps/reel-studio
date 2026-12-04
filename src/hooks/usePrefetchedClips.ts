// 回線越し（この PC 以外。スマホから Tailscale 経由など）で開いたときの、プレビュー用動画の先読み。
//
// プレビューは 1 秒足らずのカットごとに別の動画ファイルを再生する。この PC の中なら一瞬で読めるが、
// 回線越しだとカットが変わるたびの読み込みが再生に追いつかず、数カット目から黒くなる
// （iPhone の Safari は、再生が始まるまで動画を先に読んでおいてくれない）。
// そこで、使っているカットの軽量版（1 本 0.5MB ほど）を先に丸ごと読み込んでおく。
// 読み込み済みの動画は Remotion が自動で使う（prefetch）。原本（4K）は対象にしない。
import {useEffect, useRef, useState} from 'react';
import {prefetch, staticFile} from 'remotion';

/** 軽量版が無く原本が返ってきたとき（数百 MB）に、読み込みを打ち切る大きさ */
const MAX_BYTES = 24 * 1024 * 1024;
const CONCURRENCY = 3;

type Entry = {ready: boolean; free: () => void};
/** URL ごとの読み込み。カットの長さや順番を変えても読み直さないよう、部品の外に持つ */
const cache = new Map<string, Entry>();

export type PrefetchProgress = {done: number; total: number};

/** この PC の外から開いているか */
export const isAway = (hostname: string): boolean => !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname);

/**
 * @param srcs カットの素材（cuts.json の src。使う順）
 * @param mediaBase 素材 URL の先頭（`/p/<slug>/light` のときだけ先読みする）
 * @returns 先読みの進み具合。先読みしないときは null
 */
export const usePrefetchedClips = (srcs: readonly string[], mediaBase: string | null): PrefetchProgress | null => {
  const enabled = !!mediaBase && mediaBase.endsWith('/light') && isAway(window.location.hostname);
  const [progress, setProgress] = useState<PrefetchProgress | null>(null);
  const wanted = useRef<string[]>([]);
  const mounted = useRef(true);
  const key = enabled ? `${mediaBase}\n${[...new Set(srcs)].join('\n')}` : '';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const e of cache.values()) e.free();
      cache.clear();
    };
  }, []);

  useEffect(() => {
    if (!key) {
      wanted.current = [];
      setProgress(null);
      return;
    }
    // staticFile() は Preview が入れた window.remotion_staticBase（= mediaBase）を頭に付ける。エンジンが再生に使う URL と同じになる
    const urls = [...new Set(srcs)].map((src) => staticFile(src));
    wanted.current = urls;
    for (const [url, e] of cache) {
      if (urls.includes(url)) continue;
      e.free();
      cache.delete(url);
    }
    const report = () => {
      if (mounted.current) setProgress({done: wanted.current.filter((u) => cache.get(u)?.ready).length, total: wanted.current.length});
    };
    report();

    let stopped = false;
    const queue = urls.filter((u) => !cache.has(u));
    const next = (): void => {
      const url = queue.shift();
      if (stopped || !url) return;
      if (cache.has(url)) return next();
      const drop = () => {
        if (cache.get(url) === entry) cache.delete(url);
      };
      const p = prefetch(url, {
        method: 'blob-url',
        onProgress: ({loadedBytes, totalBytes}) => {
          if ((totalBytes ?? loadedBytes) <= MAX_BYTES) return;
          p.free();
          drop();
        },
      });
      const entry: Entry = {ready: false, free: p.free};
      cache.set(url, entry);
      p.waitUntilDone()
        .then(() => {
          if (cache.get(url) === entry) entry.ready = true;
        })
        .catch(drop)
        .finally(() => {
          report();
          next();
        });
    };
    for (let i = 0; i < CONCURRENCY; i++) next();
    return () => {
      stopped = true;
    };
    // srcs の中身は key に入っている
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return progress;
};
