// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';

const URL_PC = 'https://my-pc.tail0000.ts.net:8443/';
const studio = vi.hoisted(() => ({current: {} as Record<string, unknown>}));
vi.mock('../src/state/store', () => ({useStudio: () => studio.current}));
vi.mock('../src/api', () => ({api: {get: vi.fn(async () => ({data: {status: 'done'}}))}}));

import {OpenOnPc} from '../src/components/OpenOnPc';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | undefined, host: HTMLDivElement;
const assign = vi.fn();
const clean = {cuts: {dirty: false}, narration: {dirty: false}};
const setup = (over: Record<string, unknown> = {}) => {
  studio.current = {isCloud: true, active: 'umeda-reel', files: clean, config: {worker: {online: true, remoteUrl: URL_PC}}, toast: vi.fn(), addJob: vi.fn(async () => ({id: 'j1', status: 'queued'})), ...over};
};
const mount = async () => {host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => root!.render(React.createElement(OpenOnPc)));};
const openButton = () => [...host.querySelectorAll('button')].find((b) => /映像つきで開く|同期中/.test(b.textContent ?? ''))!;

beforeEach(() => {
  vi.useFakeTimers();
  assign.mockClear();
  Object.defineProperty(window, 'location', {configurable: true, value: {...window.location, assign}});
});
afterEach(() => {if (root) act(() => root!.unmount()); root = undefined; host?.remove(); vi.useRealTimers();});

it('PC の URL が届いていないとき・PC 版では何も出さない', async () => {
  setup({config: {worker: {online: true, remoteUrl: null}}});
  await mount();
  expect(host.textContent).toBe('');
  act(() => root!.unmount()); host.remove();
  setup({isCloud: false});
  await mount();
  expect(host.textContent).toBe('');
});

it('PC が未接続なら押せず、理由を出す', async () => {
  setup({config: {worker: {online: false, remoteUrl: URL_PC}}});
  await mount();
  expect(openButton().disabled).toBe(true);
  expect(host.textContent).toContain('PC が未接続');
});

it('未保存の変更があるときは移らずに知らせる', async () => {
  setup({files: {...clean, cuts: {dirty: true}}});
  await mount();
  await act(async () => openButton().click());
  expect(studio.current.toast).toHaveBeenCalledWith(expect.stringContaining('未保存'), 'error');
  expect(studio.current.addJob).not.toHaveBeenCalled();
  expect(assign).not.toHaveBeenCalled();
});

it('PC に同期させてから、同じ案件を PC 版で開く', async () => {
  setup();
  await mount();
  await act(async () => {openButton().click(); await vi.advanceTimersByTimeAsync(2000);});
  expect(studio.current.addJob).toHaveBeenCalledWith('sync', {}, 'umeda-reel', {quiet: true});
  expect(assign).toHaveBeenCalledWith(`${URL_PC}?p=umeda-reel`);
});

it('同期を頼めなくても開く', async () => {
  setup({addJob: vi.fn(async () => {throw new Error('offline');})});
  await mount();
  await act(async () => {openButton().click(); await vi.advanceTimersByTimeAsync(100);});
  expect(assign).toHaveBeenCalledWith(`${URL_PC}?p=umeda-reel`);
});

it('× で閉じられる', async () => {
  setup();
  await mount();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="案内を閉じる"]')!.click());
  expect(host.textContent).toBe('');
});
