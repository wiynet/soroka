/* Mestario Clips — короткие вертикальные видео (этап 1).
   Лента 9:16 со свайпами («Для вас» и «Подписки»), публикация, лайки (двойной тап), сохранения, комментарии
   с ответами, подписки на авторов, клипы в профиле, поиск по подписям и #хештегам, жалобы, отправка в чат.
   Видео лежат в закрытом хранилище: перед просмотром clip_play() выдаёт «билет» и считает трафик. Когда трафик
   доходит до предела (100 ГБ), Клипы встают на паузу, админы решают в Админке → Клипы, продолжать ли.
   Страница открывается на месте списка чатов (вкладка «Клипы» внизу), как Новости и Настройки. */
(function () {
  "use strict";
  if (window.MClips) return;
  const pg = document.getElementById("pgClips");
  if (!pg || typeof sb === "undefined") return;
  const side = document.querySelector(".sidebar");
  const en = () => window.SOROKA_LANG === "en";
  const COVERS = SUPABASE_URL + "/storage/v1/object/public/clip_covers/";
  const MAX_SECS = 90;

  /* ---------- стили ---------- */
  const css = `
#pgClips.cl-on { position: relative; flex: 1; min-height: 0; overflow: hidden; background: #000; color: #fff; }
#pgClips.cl-on > .clips-soon { display: none; }
.cl-player { position: absolute; inset: 0; overflow: hidden; background: #000; color: #fff; }
.cl-feed { position: absolute; inset: 0; overflow-y: auto; overflow-x: hidden; scroll-snap-type: y mandatory; overscroll-behavior: contain; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
.cl-feed::-webkit-scrollbar { display: none; }
.cl-slide { position: relative; height: 100%; scroll-snap-align: start; scroll-snap-stop: always; display: flex; align-items: center; justify-content: center; overflow: hidden; content-visibility: auto; contain-intrinsic-size: auto 100vh; }
.cl-bg { position: absolute; inset: -40px; width: calc(100% + 80px); height: calc(100% + 80px); object-fit: cover; filter: blur(34px) brightness(.42) saturate(1.2); pointer-events: none; }
.cl-stage { position: relative; height: 100%; width: 100%; background: #000; overflow: hidden; }
.cl-stage > .cl-vid, .cl-stage > .cl-poster { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: transparent; }
.cl-stage.fill > .cl-vid, .cl-stage.fill > .cl-poster { object-fit: cover; }
.cl-stage > .cl-vid { opacity: 0; transition: opacity .18s; }
.cl-stage > .cl-vid.on { opacity: 1; }
.cl-shade { position: absolute; left: 0; right: 0; bottom: 0; height: 42%; background: linear-gradient(transparent, rgb(0 0 0 / .62)); pointer-events: none; }
.cl-shade.top { top: 0; bottom: auto; height: 120px; background: linear-gradient(rgb(0 0 0 / .45), transparent); }
.cl-big { position: absolute; left: 50%; top: 50%; translate: -50% -50%; width: 74px; height: 74px; border-radius: 50%; display: grid; place-items: center; background: rgb(0 0 0 / .38); pointer-events: none; opacity: 0; transform: scale(.7); transition: opacity .18s, transform .22s var(--ease, ease); }
.cl-big svg { width: 38px; height: 38px; margin-left: 4px; }
.cl-slide.upaused .cl-big { opacity: 1; transform: none; }
.cl-spin { position: absolute; left: 50%; top: 50%; width: 38px; height: 38px; margin: -19px 0 0 -19px; border-radius: 50%; border: 3px solid rgb(255 255 255 / .25); border-top-color: #fff; animation: cl-rot .8s linear infinite; pointer-events: none; opacity: 0; transition: opacity .2s .25s; }
.cl-slide.wait .cl-spin { opacity: 1; }
@keyframes cl-rot { to { transform: rotate(360deg); } }
.cl-err { position: absolute; inset: 0; display: grid; place-content: center; gap: 10px; text-align: center; padding: 24px; font-size: 15px; color: rgb(255 255 255 / .85); }
.cl-err .btn { justify-self: center; }
.cl-rail { position: absolute; right: 6px; bottom: calc(96px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; align-items: center; gap: 14px; z-index: 2; }
.cl-rb { display: grid; justify-items: center; gap: 2px; border: 0; padding: 0; background: none; color: #fff; font: 600 12.5px/1.1 system-ui, sans-serif; text-shadow: 0 1px 3px rgb(0 0 0 / .6); min-width: 48px; cursor: pointer; }
.cl-rb svg { width: 34px; height: 34px; filter: drop-shadow(0 1px 3px rgb(0 0 0 / .5)); transition: transform .2s var(--ease, ease); }
.cl-rb:active svg { transform: scale(.86); }
.cl-rb.on.lk svg { color: #ff2d55; }
.cl-rb.on.sv svg { color: #ffc93c; }
.cl-rb.pop svg { animation: cl-pop .42s var(--ease, ease); }
@keyframes cl-pop { 40% { transform: scale(1.32); } }
.cl-avw { position: relative; margin-bottom: 8px; }
.cl-avw > button.cl-av { border: 0; padding: 0; background: none; display: block; border-radius: 50%; box-shadow: 0 0 0 2px #fff; }
.cl-avw .avatar { width: 46px; height: 46px; font-size: 16px; }
.cl-fol { position: absolute; left: 50%; bottom: -9px; translate: -50% 0; width: 22px; height: 22px; border-radius: 50%; border: 0; padding: 0; display: grid; place-items: center; background: var(--accent, #19c3b5); color: #fff; box-shadow: 0 2px 6px rgb(0 0 0 / .35); transition: transform .25s var(--ease, ease), opacity .25s; }
.cl-fol svg { width: 14px; height: 14px; }
.cl-fol.done { transform: scale(0) rotate(90deg); opacity: 0; pointer-events: none; }
.cl-meta { position: absolute; left: 12px; right: 76px; bottom: calc(92px + env(safe-area-inset-bottom, 0px)); z-index: 2; display: grid; gap: 6px; text-shadow: 0 1px 3px rgb(0 0 0 / .55); font-size: 14.5px; line-height: 1.35; }
.cl-name { justify-self: start; display: inline-flex; align-items: center; gap: 5px; border: 0; padding: 0; background: none; color: #fff; font: 700 16px/1.2 system-ui, sans-serif; cursor: pointer; max-width: 100%; }
.cl-name .vtick { width: 16px; height: 16px; }
.cl-name .cl-when { font-weight: 500; font-size: 13px; opacity: .75; }
.cl-cap { white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; cursor: pointer; }
.cl-cap.open { -webkit-line-clamp: unset; display: block; max-height: 40vh; overflow-y: auto; }
.cl-cap a, .cl-ctx a { color: inherit; font-weight: 700; text-decoration: none; cursor: pointer; }
.cl-ctx a { color: var(--accent, #19c3b5); font-weight: 600; }
.cl-music { display: flex; align-items: center; gap: 6px; font-size: 13.5px; opacity: .92; min-width: 0; }
.cl-music svg { width: 15px; height: 15px; flex: none; }
.cl-music span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cl-tags { display: flex; gap: 6px; flex-wrap: wrap; }
.cl-tag { font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 99px; background: rgb(0 0 0 / .45); }
.cl-prog { position: absolute; left: 0; right: 0; bottom: calc(78px + env(safe-area-inset-bottom, 0px)); height: 14px; z-index: 3; cursor: pointer; touch-action: none; }
.cl-prog::before, .cl-prog > i { content: ""; position: absolute; left: 0; right: 0; bottom: 5px; height: 2px; background: rgb(255 255 255 / .22); border-radius: 2px; }
.cl-prog > i { background: #fff; transform-origin: 0 50%; transform: scaleX(0); }
.cl-prog:hover::before, .cl-prog:hover > i, .cl-prog.drag::before, .cl-prog.drag > i { height: 4px; bottom: 4px; }
.cl-heart { position: absolute; width: 96px; height: 96px; margin: -48px 0 0 -48px; color: #ff2d55; pointer-events: none; z-index: 4; filter: drop-shadow(0 4px 12px rgb(0 0 0 / .35)); animation: cl-burst .8s var(--ease, ease) forwards; }
@keyframes cl-burst { 0% { transform: scale(.2) rotate(var(--r, 0deg)); opacity: 0; } 15% { transform: scale(1.15) rotate(var(--r, 0deg)); opacity: 1; } 30% { transform: scale(.95) rotate(var(--r, 0deg)); } 75% { opacity: 1; transform: scale(1) rotate(var(--r, 0deg)) translateY(0); } 100% { opacity: 0; transform: scale(1.3) rotate(var(--r, 0deg)) translateY(-60px); } }
.cl-top { position: absolute; left: 0; right: 0; top: 0; z-index: 5; display: flex; align-items: center; gap: 8px; padding: 10px 10px 8px; padding-top: calc(10px + env(safe-area-inset-top, 0px)); pointer-events: none; }
.cl-top > * { pointer-events: auto; }
.cl-ib { width: 40px; height: 40px; border-radius: 50%; border: 0; padding: 0; display: grid; place-items: center; background: rgb(0 0 0 / .28); color: #fff; flex: none; cursor: pointer; backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); }
.cl-ib svg { width: 22px; height: 22px; }
.cl-ib .avatar { width: 32px; height: 32px; font-size: 12px; }
.cl-ib.plus { background: var(--accent, #19c3b5); }
.cl-modes { flex: 1; display: flex; justify-content: center; gap: 18px; }
.cl-modes button { border: 0; background: none; padding: 6px 2px; color: rgb(255 255 255 / .66); font: 700 16.5px/1 system-ui, sans-serif; position: relative; text-shadow: 0 1px 3px rgb(0 0 0 / .5); cursor: pointer; }
.cl-modes button[aria-selected="true"] { color: #fff; }
.cl-modes button[aria-selected="true"]::after { content: ""; position: absolute; left: 50%; bottom: -4px; width: 22px; height: 3px; margin-left: -11px; border-radius: 3px; background: #fff; }
.cl-mute { position: absolute; left: 50%; top: calc(62px + env(safe-area-inset-top, 0px)); translate: -50% 0; z-index: 6; display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 99px; border: 0; background: rgb(0 0 0 / .55); color: #fff; font: 600 13.5px/1 system-ui, sans-serif; backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); cursor: pointer; }
.cl-mute svg { width: 18px; height: 18px; }
.cl-mute[hidden] { display: none; }
.cl-nav { display: none; }
.cl-empty { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 12px; padding: 24px 28px 120px; text-align: center; }
.cl-empty .ico { width: 84px; height: 84px; border-radius: 26px; display: grid; place-items: center; background: linear-gradient(140deg, var(--accent, #19c3b5), #2fb8ff); box-shadow: 0 14px 40px -12px color-mix(in srgb, var(--accent, #19c3b5) 70%, transparent); }
.cl-empty .ico svg { width: 42px; height: 42px; color: #fff; }
.cl-empty h3 { margin: 6px 0 0; font-size: 22px; }
.cl-empty p { margin: 0; max-width: 320px; color: rgb(255 255 255 / .7); line-height: 1.45; }
.cl-empty .btn { margin-top: 6px; }
.cl-slide.end { flex-direction: column; gap: 10px; color: rgb(255 255 255 / .7); text-align: center; padding: 24px; }
@media (min-width: 761px) {
  .cl-slide { padding: 14px 0 92px; box-sizing: border-box; }
  .cl-stage { width: auto; height: 100%; aspect-ratio: 9 / 16; max-width: calc(100% - 180px); border-radius: 16px; box-shadow: 0 20px 60px rgb(0 0 0 / .5); }
  .cl-stage.wide { aspect-ratio: 16 / 9; max-width: calc(100% - 200px); height: auto; width: min(calc(100% - 200px), 960px); }
  .cl-rail { position: static; align-self: flex-end; margin: 0 0 6px 14px; }
  .cl-rb { color: #fff; }
  .cl-rb .ic { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; background: rgb(255 255 255 / .12); transition: background .15s; }
  .cl-rb:hover .ic { background: rgb(255 255 255 / .2); }
  .cl-rb svg { width: 26px; height: 26px; filter: none; }
  .cl-meta { bottom: 20px; right: 16px; }
  .cl-prog { bottom: 0; }
  .cl-top { max-width: 760px; margin: 0 auto; }
  .cl-mute { top: 66px; }
  .cl-nav { display: flex; position: absolute; right: 22px; top: 50%; translate: 0 -50%; z-index: 5; flex-direction: column; gap: 10px; }
  .cl-nav .cl-ib { width: 46px; height: 46px; background: rgb(255 255 255 / .12); }
  .cl-nav .cl-ib:hover { background: rgb(255 255 255 / .22); }
  .cl-nav .cl-ib:disabled { opacity: .3; cursor: default; }
}
/* комментарии: снизу на телефоне, справа на компьютере */
dialog.cl-sheet { margin: auto 0 0; width: 100%; max-width: 100%; height: 74vh; height: 74dvh; max-height: 74dvh; border: 0; border-radius: 20px 20px 0 0; padding: 0; overflow: hidden; }
dialog.cl-sheet[open] { display: flex; flex-direction: column; animation: cl-up .32s var(--ease, ease); }
dialog.cl-sheet::backdrop { background: rgb(0 0 0 / .15); }
@keyframes cl-up { from { transform: translateY(40%); opacity: .4; } }
@media (min-width: 761px) {
  dialog.cl-sheet { margin: 0 0 0 auto; width: 420px; height: 100vh; height: 100dvh; max-height: none; border-radius: 0; border-left: 1px solid var(--line); }
  dialog.cl-sheet[open] { animation: cl-left .3s var(--ease, ease); }
  @keyframes cl-left { from { transform: translateX(30%); opacity: .4; } }
}
.cl-sh-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 12px 10px 10px 16px; border-bottom: 1px solid var(--line); }
.cl-sh-head h3 { flex: 1; margin: 0; font-size: 16.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cl-sh-head .seg { order: 3; flex-basis: 100%; width: auto; }
.cl-sh-head .seg button { padding-top: 6px; padding-bottom: 6px; font-size: 13.5px; }
.cl-sh-head .icon-btn svg { width: 22px; height: 22px; }
.cl-coms { flex: 1; min-height: 0; overflow-y: auto; padding: 6px 0 10px; overscroll-behavior: contain; }
.cl-com { display: grid; grid-template-columns: 38px minmax(0, 1fr) auto; gap: 10px; padding: 8px 14px; align-items: start; }
.cl-com.rep { grid-template-columns: 28px minmax(0, 1fr) auto; padding-left: 62px; }
.cl-com.fresh { animation: cl-fresh 1.2s ease; }
@keyframes cl-fresh { from { background: color-mix(in srgb, var(--accent, #19c3b5) 18%, transparent); } }
.cl-com > button.cl-cav { border: 0; padding: 0; background: none; }
.cl-com .avatar { width: 38px; height: 38px; font-size: 14px; }
.cl-com.rep .avatar { width: 28px; height: 28px; font-size: 11px; }
.cl-cn { display: flex; align-items: center; gap: 5px; font-size: 13px; color: var(--muted); min-width: 0; flex-wrap: wrap; }
.cl-cn b { color: var(--ink); font-weight: 650; cursor: pointer; }
.cl-cn .vtick { width: 14px; height: 14px; }
.cl-pinl { font-size: 11.5px; font-weight: 700; color: var(--accent, #19c3b5); }
.cl-own { font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 6px; background: color-mix(in srgb, var(--accent, #19c3b5) 16%, transparent); color: var(--accent, #19c3b5); }
.cl-ctx { margin-top: 2px; font-size: 14.5px; line-height: 1.38; white-space: pre-wrap; overflow-wrap: anywhere; }
.cl-ca { display: flex; gap: 14px; margin-top: 4px; font-size: 13px; }
.cl-ca button { border: 0; padding: 0; background: none; color: var(--muted); font-weight: 600; font-size: 13px; cursor: pointer; }
.cl-clk { display: grid; justify-items: center; gap: 1px; border: 0; padding: 4px 0 0; background: none; color: var(--muted); font-size: 12px; min-width: 32px; cursor: pointer; }
.cl-clk svg { width: 18px; height: 18px; }
.cl-clk.on { color: #ff2d55; }
.cl-more-reps { margin: 0 0 4px 62px; border: 0; background: none; color: var(--muted); font-weight: 600; font-size: 13px; padding: 4px 0; cursor: pointer; }
.cl-foot { border-top: 1px solid var(--line); padding: 8px 10px calc(8px + env(safe-area-inset-bottom, 0px)); display: grid; gap: 6px; }
.cl-replying { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); }
.cl-replying button { margin-left: auto; border: 0; background: none; color: var(--muted); padding: 2px 6px; font-size: 16px; cursor: pointer; }
.cl-inrow { display: flex; gap: 8px; align-items: flex-end; }
.cl-inrow textarea { flex: 1; resize: none; min-height: 42px; max-height: 120px; padding: 10px 14px; border-radius: 21px; font: inherit; line-height: 1.35; }
.cl-inrow .btn { height: 42px; border-radius: 21px; padding: 0 16px; }
.cl-note { padding: 28px 20px; text-align: center; color: var(--muted); }
/* публикация */
dialog.cl-compose .dlg, dialog.cl-search .dlg { max-height: none; }
dialog.cl-compose .dlg { display: grid; gap: 14px; align-content: start; padding: 14px 16px calc(18px + env(safe-area-inset-bottom, 0px)); overflow-y: auto; height: 100%; box-sizing: border-box; max-width: 860px; margin: 0 auto; }
.cl-cp-head { display: flex; align-items: center; gap: 8px; }
.cl-cp-head h2 { flex: 1; margin: 0; font-size: 20px; text-align: center; }
.cl-cp-body { display: grid; gap: 16px; }
@media (min-width: 761px) { .cl-cp-body { grid-template-columns: 300px minmax(0, 1fr); align-items: start; } }
.cl-cp-prev { position: relative; width: min(300px, 62vw); aspect-ratio: 9 / 16; margin: 0 auto; border-radius: 16px; overflow: hidden; background: #000; }
.cl-cp-prev video { width: 100%; height: 100%; object-fit: contain; }
.cl-cp-form { display: grid; gap: 12px; align-content: start; }
.cl-cp-form textarea { min-height: 96px; resize: vertical; }
.cl-cp-cover { display: grid; gap: 6px; }
.cl-cp-cover input { width: 100%; accent-color: var(--accent, #19c3b5); }
.cl-prog-bar { height: 6px; border-radius: 6px; background: color-mix(in srgb, var(--ink) 12%, transparent); overflow: hidden; }
.cl-prog-bar > i { display: block; height: 100%; width: 0; background: var(--accent, #19c3b5); transition: width .2s; }
/* поиск */
dialog.cl-search .dlg { display: grid; gap: 12px; align-content: start; padding: 12px 14px 20px; height: 100%; box-sizing: border-box; overflow-y: auto; max-width: 980px; margin: 0 auto; }
.cl-sr-head { display: flex; gap: 8px; align-items: center; }
.cl-sr-head .input { flex: 1; }
.cl-chips { display: flex; gap: 8px; flex-wrap: wrap; }
.cl-chips button { border: 0; padding: 7px 12px; border-radius: 99px; background: var(--panel-2); color: var(--ink); font-weight: 600; font-size: 13.5px; cursor: pointer; }
/* сетка клипов: профиль, поиск */
.cl-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px; }
@media (min-width: 761px) { dialog.cl-search .cl-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
.cl-tile { position: relative; aspect-ratio: 9 / 16; border: 0; padding: 0; overflow: hidden; background: linear-gradient(160deg, #1c2b33, #0b1216); border-radius: 6px; color: #fff; cursor: pointer; }
.cl-tile img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .3s; }
.cl-tile:hover img { transform: scale(1.04); }
.cl-tile .cl-tv { position: absolute; left: 6px; bottom: 5px; display: flex; align-items: center; gap: 3px; font: 700 12px/1 system-ui, sans-serif; text-shadow: 0 1px 3px rgb(0 0 0 / .7); }
.cl-tile .cl-tv svg { width: 13px; height: 13px; }
.cl-tile .cl-tb { position: absolute; right: 5px; top: 5px; display: flex; gap: 4px; }
.cl-tile .cl-tb span { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: rgb(0 0 0 / .5); }
.cl-tile .cl-tb svg { width: 13px; height: 13px; }
.cl-pstats { display: flex; justify-content: center; gap: 22px; text-align: center; padding: 4px 0 2px; }
.cl-pstats b { display: block; font-size: 17px; }
.cl-pstats span { font-size: 12.5px; color: var(--muted); }
.cl-pbtns { display: flex; gap: 8px; justify-content: center; }
.cl-pane { display: grid; gap: 12px; }
.cl-pane .empty-note { text-align: center; }
/* просмотр клипов из профиля, поиска и по ссылке */
dialog.cl-view { background: #000; color: #fff; overflow: hidden; }
dialog.cl-view[open] { display: block; }
dialog.cl-view .cl-slide { padding-bottom: 14px; }
dialog.cl-view .cl-rail { bottom: calc(26px + env(safe-area-inset-bottom, 0px)); }
dialog.cl-view .cl-meta { bottom: calc(22px + env(safe-area-inset-bottom, 0px)); }
dialog.cl-view .cl-prog { bottom: calc(4px + env(safe-area-inset-bottom, 0px)); }
@media (min-width: 761px) { dialog.cl-view .cl-slide { padding: 14px 0; } dialog.cl-view .cl-meta { bottom: 20px; } dialog.cl-view .cl-prog { bottom: 0; } }
/* админка */
.cl-adm { display: grid; gap: 12px; }
.cl-adm .cl-meter { height: 10px; border-radius: 10px; background: color-mix(in srgb, var(--ink) 10%, transparent); overflow: hidden; }
.cl-adm .cl-meter > i { display: block; height: 100%; background: var(--accent, #19c3b5); }
.cl-adm .cl-meter.hot > i { background: #ff9f0a; }
.cl-adm .cl-meter.full > i { background: #ff3b30; }
.cl-adm .cl-kv { display: grid; grid-template-columns: 1fr auto; gap: 6px 12px; font-size: 14px; }
.cl-adm .cl-kv span:nth-child(even) { font-weight: 700; text-align: right; }
.cl-adm .actions { flex-wrap: wrap; }
.cl-paused { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 12px; padding: 24px 28px 120px; text-align: center; }
.cl-paused p { margin: 0; color: rgb(255 255 255 / .75); max-width: 320px; line-height: 1.45; }
@media (prefers-reduced-motion: reduce) { .cl-heart, dialog.cl-sheet[open], .cl-rb.pop svg { animation: none; } .cl-heart { display: none; } }
`;
  document.head.append(h("style", {}, css));

  /* ---------- значки ---------- */
  const SVG = {
    heart: '<path d="M12 21.2 3.9 13.3A5.3 5.3 0 0 1 11.4 5.8l.6.6.6-.6a5.3 5.3 0 0 1 7.5 7.5z" fill="currentColor"/>',
    com: '<path d="M12 3.5c5 0 9 3.5 9 7.9s-4 7.9-9 7.9c-1 0-2-.1-2.9-.4L4.5 20.8l1.3-3.9C4 15.4 3 13.5 3 11.4c0-4.4 4-7.9 9-7.9z" fill="currentColor"/>',
    save: '<path d="M6.5 3h11A1.5 1.5 0 0 1 19 4.5v16.2a.6.6 0 0 1-.95.5L12 16.9l-6.05 4.3a.6.6 0 0 1-.95-.5V4.5A1.5 1.5 0 0 1 6.5 3z" fill="currentColor"/>',
    share: '<path d="M13.5 4.2v4.1C6.7 9 3.6 13.4 3 19.4c2.2-3.4 5.6-5 10.5-5v4.2l7.5-7.2z" fill="currentColor"/>',
    dots: '<g fill="currentColor"><circle cx="5.5" cy="12" r="2.1"/><circle cx="12" cy="12" r="2.1"/><circle cx="18.5" cy="12" r="2.1"/></g>',
    snd: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></g>',
    mute: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="m16 9.5 5 5M21 9.5l-5 5"/></g>',
    note: '<path d="M9 17.5V6.2l10-2.2v11.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="6.5" cy="17.5" r="2.5" fill="currentColor"/><circle cx="16.5" cy="15.2" r="2.5" fill="currentColor"/>',
    up: '<path d="m6 15 6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    down: '<path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    x: '<path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    eye: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
  };
  function sv(name) { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.innerHTML = SVG[name]; return s; }

  /* ---------- мелочи ---------- */
  const me = () => (state.me && state.me.id) || "";
  const isAdm = () => !!state.isAdmin;
  function cnum(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    const f = (x, s) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10).toString().replace(".", en() ? "." : ",") + s;
    return n < 1e6 ? f(n / 1e3, "K") : f(n / 1e6, "M");
  }
  function ago(iso) {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return T("сейчас");
    if (s < 3600) return Math.floor(s / 60) + T(" мин");
    if (s < 86400) return Math.floor(s / 3600) + T(" ч");
    if (s < 7 * 86400) return Math.floor(s / 86400) + T(" дн");
    const d = new Date(iso);
    return d.toLocaleDateString(en() ? "en-GB" : "ru-RU", { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "2-digit" });
  }
  const coverUrl = (p) => COVERS + String(p).split("/").map(encodeURIComponent).join("/");
  const avOf = (a, size) => avatar(a ? a.display_name : "?", a ? a.id : "?", size, a ? a.avatar_path : null);
  function errText(e) {
    const m = String((e && e.message) || e || "");
    if (/paused/.test(m)) return T("Клипы сейчас на паузе: администраторы решают, продолжать ли");
    if (/limit/.test(m)) return T("Слишком часто — попробуйте чуть позже");
    if (/comments off/.test(m)) return T("Автор отключил комментарии");
    if (/blocked|not allowed/.test(m)) return T("Это действие недоступно");
    if (/not found/.test(m)) return T("Клип недоступен: его удалили или скрыли");
    if (/no file/.test(m)) return T("Видео не загрузилось — попробуйте ещё раз");
    return T("Не получилось. Попробуйте ещё раз");
  }
  async function rpc(name, args) {
    const r = await sb.rpc(name, args);
    if (r.error) throw r.error;
    return r.data;
  }
  // текст с #хештегами и @упоминаниями
  function rich(text, onTag) {
    const out = [], re = /(#[\p{L}\p{N}_]{1,50}|@[a-z][a-z0-9_]{3,31})/giu;
    let last = 0, m;
    const s = String(text || "");
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      const w = m[0];
      out.push(h("a", { href: "#", onclick: (e) => { e.preventDefault(); e.stopPropagation(); if (w[0] === "#") onTag(w); else openMention(w.slice(1)); } }, w));
      last = re.lastIndex;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  async function openMention(name) {
    if (typeof handleLink === "function") handleLink("#@" + name.toLowerCase());
  }
  async function openAuthor(a) {
    if (!a) return;
    if (view.open) view.close();
    const r = await sb.from("profiles").select(PF).eq("id", a.id).maybeSingle();
    await showUser(r.data || a);
    if (typeof showUserTab === "function") showUserTab("clips");
  }
  function tickFor(a) { return typeof preTick === "function" && a ? preTick(a) : null; }

  /* ---------- состояние ---------- */
  const urls = new Map();          // id → { url, exp }
  let serverPaused = false, soundOn = true;
  const players = new Set();
  const listeners = new Set();      // обновление счётчиков в карточках: clip → перерисовать
  function emit(c) { for (const fn of listeners) try { fn(c); } catch (e) {} }

  async function srcOf(c) {
    const hit = urls.get(c.id);
    if (hit && hit.exp > Date.now()) return hit.url;
    const t = await rpc("clip_play", { p_clip: c.id });
    if (t && t.paused) { setPaused(true); throw new Error("paused"); }
    const s = await sb.storage.from("clips").createSignedUrl(c.path, 3600);
    if (s.error || !s.data) throw s.error || new Error("no url");
    urls.set(c.id, { url: s.data.signedUrl, exp: Date.now() + 15 * 60 * 1000 });
    return s.data.signedUrl;
  }
  function setPaused(on) {
    if (serverPaused === on) return;
    serverPaused = on;
    if (on && !isAdm()) for (const p of players) p.pauseAll();
    paintMain();
  }

  /* ---------- плеер: вертикальная лента со свайпами ---------- */
  // opts: { root, items, start, more: async () => [клипы] | null, canPlay: () => bool, top: узел шапки, empty: () => узел, onEmptyMore }
  function makePlayer(opts) {
    const P = { items: [], slides: [], idx: -1, loading: false, done: !opts.more, upaused: false, destroyed: false };
    const root = h("div", { class: "cl-player" });
    const feed = h("div", { class: "cl-feed" });
    root.append(feed);
    if (opts.top) root.append(opts.top);
    const muteBtn = h("button", { class: "cl-mute", type: "button", hidden: true, onclick: (e) => { e.stopPropagation(); soundOn = true; applySound(); } }, sv("mute"), T("Включить звук"));
    root.append(muteBtn);
    const navUp = h("button", { class: "cl-ib", type: "button", "aria-label": T("Предыдущий"), onclick: () => go(P.idx - 1) }, sv("up"));
    const navDn = h("button", { class: "cl-ib", type: "button", "aria-label": T("Следующий"), onclick: () => go(P.idx + 1) }, sv("down"));
    root.append(h("div", { class: "cl-nav" }, navUp, navDn));
    opts.root.append(root);

    const pool = [0, 1, 2].map(() => {
      const v = document.createElement("video");
      v.className = "cl-vid"; v.playsInline = true; v.loop = true; v.preload = "auto"; v.muted = !soundOn;
      v.setAttribute("playsinline", ""); v.setAttribute("webkit-playsinline", ""); v.disablePictureInPicture = true;
      v._i = -1; v._cid = 0;
      v.addEventListener("playing", () => { const s = P.slides[v._i]; if (s) s.classList.remove("wait"); v.classList.add("on"); });
      v.addEventListener("waiting", () => { const s = P.slides[v._i]; if (s && v._i === P.idx) s.classList.add("wait"); });
      v.addEventListener("loadeddata", () => { v.classList.add("on"); });
      v.addEventListener("timeupdate", () => { if (v._i === P.idx) onTime(v); });
      v.addEventListener("error", () => { if (v._cid) urls.delete(v._cid); const s = P.slides[v._i]; if (s && v._i === P.idx) slideErr(s, T("Видео не загрузилось")); });
      return v;
    });

    const io = new IntersectionObserver((ents) => {
      for (const e of ents) if (e.isIntersecting && e.intersectionRatio >= 0.6) { const i = P.slides.indexOf(e.target); if (i >= 0) setActive(i); }
    }, { root: feed, threshold: [0.6] });

    /* --- слайды --- */
    function slideErr(s, text) {
      s.classList.remove("wait");
      const old = s.querySelector(".cl-err"); if (old) old.remove();
      s.querySelector(".cl-stage").append(h("div", { class: "cl-err" }, h("div", {}, text),
        h("button", { class: "btn ghost", type: "button", onclick: (e) => { e.stopPropagation(); e.currentTarget.parentNode.remove(); const i = P.slides.indexOf(s); const v = videoAt(i); if (v) { v._cid = 0; v.removeAttribute("src"); } prepare(i, true); } }, T("Повторить"))));
    }
    function railBtn(cls, name, count, label, fn) {
      const b = h("button", { class: "cl-rb " + cls, type: "button", "aria-label": label, onclick: (e) => { e.stopPropagation(); fn(e, b); } },
        h("span", { class: "ic" }, sv(name)), count == null ? null : h("span", { class: "n" }, count));
      return b;
    }
    function build(c) {
      const vert = c.h / Math.max(1, c.w) >= 1.5;
      const s = h("div", { class: "cl-slide" });
      s._c = c;
      if (c.cover) s.append(h("img", { class: "cl-bg", src: coverUrl(c.cover), alt: "", loading: "lazy", decoding: "async" }));
      const stage = h("div", { class: "cl-stage" + (vert && phoneLayout() ? " fill" : "") + (c.w > c.h * 1.1 ? " wide" : "") });
      if (c.cover) stage.append(h("img", { class: "cl-poster", src: coverUrl(c.cover), alt: "", decoding: "async" }));
      stage.append(h("div", { class: "cl-shade top" }), h("div", { class: "cl-shade" }), h("div", { class: "cl-big" }, sv("eye")), h("div", { class: "cl-spin" }));
      // подпись: автор, текст, звук
      const a = c.author || {};
      const cap = c.caption ? h("div", { class: "cl-cap", onclick: (e) => { e.stopPropagation(); e.currentTarget.classList.toggle("open"); } }, ...rich(c.caption, (t) => openSearch(t))) : null;
      const tags = [];
      if (c.visibility === "followers") tags.push(h("span", { class: "cl-tag" }, T("Для подписчиков")));
      if (c.visibility === "me") tags.push(h("span", { class: "cl-tag" }, T("Только я")));
      if (c.hidden) tags.push(h("span", { class: "cl-tag" }, T("Скрыт из ленты")));
      stage.append(h("div", { class: "cl-meta" },
        h("button", { class: "cl-name", type: "button", onclick: (e) => { e.stopPropagation(); openAuthor(a); } }, "@" + (a.username || ""), tickFor(a), h("span", { class: "cl-when" }, "· " + ago(c.created_at))),
        tags.length ? h("div", { class: "cl-tags" }, ...tags) : null,
        cap,
        h("div", { class: "cl-music" }, sv("note"), h("span", {}, T("Оригинальный звук · ") + (a.display_name || a.username || "")))));
      const prog = h("div", { class: "cl-prog" }, h("i"));
      seekable(prog);
      stage.append(prog);
      // кнопки справа
      const mine = c.user_id === me();
      const fol = !mine && !c.following ? h("button", { class: "cl-fol", type: "button", "aria-label": T("Подписаться"), onclick: (e) => { e.stopPropagation(); follow(c, true); } }, icon("plus")) : null;
      const rail = h("div", { class: "cl-rail" },
        h("div", { class: "cl-avw" }, h("button", { class: "cl-av", type: "button", "aria-label": T("Профиль автора"), onclick: (e) => { e.stopPropagation(); openAuthor(a); } }, avOf(a)), fol),
        railBtn("lk" + (c.liked ? " on" : ""), "heart", cnum(c.likes), T("Нравится"), () => like(c, !c.liked)),
        railBtn("cm", "com", c.allow_comments ? cnum(c.comments) : "—", T("Комментарии"), () => openComments(c)),
        railBtn("sv" + (c.saved ? " on" : ""), "save", cnum(c.saves), T("Сохранить"), () => save(c, !c.saved)),
        railBtn("sh", "share", cnum(c.shares), T("Поделиться"), (e, b) => shareMenu(c, b)),
        railBtn("mo", "dots", null, T("Ещё"), (e, b) => moreMenu(c, b, P)),
        phoneLayout() ? null : railBtn("snd", soundOn ? "snd" : "mute", null, T("Звук"), () => { soundOn = !soundOn; applySound(); }));
      s.append(stage, rail);
      s.addEventListener("click", (e) => tap(e, s));
      s.addEventListener("dblclick", (e) => e.preventDefault());
      return s;
    }
    function paintSlide(s) {
      const c = s._c, r = s.querySelector(".cl-rail");
      if (!r) return;
      const lk = r.querySelector(".lk"), sv_ = r.querySelector(".sv"), cm = r.querySelector(".cm"), sh = r.querySelector(".sh");
      lk.classList.toggle("on", !!c.liked); lk.querySelector(".n").textContent = cnum(c.likes);
      sv_.classList.toggle("on", !!c.saved); sv_.querySelector(".n").textContent = cnum(c.saves);
      cm.querySelector(".n").textContent = c.allow_comments ? cnum(c.comments) : "—";
      sh.querySelector(".n").textContent = cnum(c.shares);
      const f = r.querySelector(".cl-fol"); if (f) f.classList.toggle("done", !!c.following);
    }
    const onClip = (c) => {
      for (const s of P.slides) {
        if (!s._c) continue;
        if (c._fol) { if (s._c.user_id === c.user_id) { s._c.following = c.following; paintSlide(s); } }
        else if (s._c.id === c.id) { if (s._c !== c) Object.assign(s._c, c); paintSlide(s); }
      }
    };
    listeners.add(onClip);

    function append(list) {
      const fresh = [];
      for (const c of list) {
        if (P.items.some((x) => x.id === c.id)) continue;
        P.items.push(c);
        const s = build(c);
        P.slides.push(s);
        fresh.push(s);
      }
      const end = feed.querySelector(".cl-slide.end");
      for (const s of fresh) { if (end) feed.insertBefore(s, end); else feed.append(s); io.observe(s); }
      paintNav();
    }
    function showEnd() {
      if (feed.querySelector(".cl-slide.end") || !P.items.length) return;
      feed.append(h("div", { class: "cl-slide end" }, h("b", {}, T("Вы всё посмотрели")), h("div", {}, T("Загляните позже — появятся новые клипы"))));
    }
    async function loadMore() {
      if (P.loading || P.done || !opts.more) return;
      P.loading = true;
      try {
        const list = await opts.more(P.items);
        if (P.destroyed) return;
        if (!list || !list.length) { P.done = true; showEnd(); }
        else append(list);
      } catch (e) {
        if (/paused/.test(String(e && e.message))) setPaused(true);
      } finally { P.loading = false; }
      if (!P.items.length && opts.empty) { feed.replaceChildren(); root.querySelector(".cl-empty") || root.append(opts.empty()); }
      if (P.idx < 0 && P.items.length) setActive(0);
    }

    /* --- видео --- */
    const videoAt = (i) => pool.find((v) => v._i === i);
    async function prepare(i, force) {
      const c = P.items[i], s = P.slides[i];
      if (!c || !s || P.destroyed) return;
      let v = videoAt(i);
      if (!v) {
        v = pool.find((x) => x._i < 0 || Math.abs(x._i - P.idx) > 1) || pool.find((x) => x._i !== P.idx);
        v.pause(); v.classList.remove("on");
        v._i = i; v._cid = 0;
        v.removeAttribute("src"); try { v.load(); } catch (e) {}
        const st = s.querySelector(".cl-stage");
        st.insertBefore(v, st.querySelector(".cl-shade"));
      }
      if (v._cid === c.id && v.getAttribute("src")) return v;
      if (serverPaused && !isAdm() && c.user_id !== me()) return null;
      // соседний клип грузим заранее, только если ссылка уже есть или это следующий (так быстрее открывается)
      if (!force && i < P.idx && !urls.has(c.id)) return null;
      if (i === P.idx) s.classList.add("wait");
      try {
        const u = await srcOf(c);
        if (v._i !== i || P.destroyed) return null;
        v._cid = c.id;
        v.muted = !soundOn;
        v.src = u;
        return v;
      } catch (e) {
        if (i === P.idx) slideErr(s, errText(e));
        return null;
      }
    }
    function canPlay() { return !P.destroyed && opts.canPlay() && !document.hidden && (!serverPaused || isAdm() || (P.items[P.idx] && P.items[P.idx].user_id === me())); }
    function playCur() {
      const v = videoAt(P.idx);
      const s = P.slides[P.idx];
      if (!v || !s || !v.getAttribute("src")) return;
      if (!canPlay() || P.upaused) { if (!v.paused) v.pause(); return; }
      if (!v.paused) return;
      v.muted = !soundOn;
      const p = v.play();
      if (p && p.catch) p.catch(() => {
        // без жеста браузер не даёт играть со звуком — играем без звука и показываем кнопку
        if (!v.muted) { soundOn = false; applySound(); v.muted = true; v.play().catch(() => {}); }
      });
    }
    function applySound() {
      for (const p of players) p.sound();
    }
    P.sound = () => {
      for (const v of pool) v.muted = !soundOn;
      muteBtn.hidden = soundOn || P.idx < 0;
      for (const s of P.slides) { const b = s.querySelector(".snd .ic"); if (b) b.replaceChildren(sv(soundOn ? "snd" : "mute")); }
      if (soundOn) playCur();
    };

    /* --- просмотры: сколько смотрели, досмотрели ли (для рекомендаций) --- */
    let W = null;
    function onTime(v) {
      const c = P.items[P.idx]; if (!c || !W || W.id !== c.id) return;
      const t = v.currentTime, dur = v.duration || c.dur || 0;
      if (W.lastT != null) {
        const d = t - W.lastT;
        if (d > 0 && d < 1.6) W.secs += d;
        else if (d < -1 && dur && W.lastT > dur * 0.6) { W.done = true; W.loops++; }
      }
      W.lastT = t;
      if (dur && t >= dur * 0.92) W.done = true;
      const bar = P.slides[P.idx].querySelector(".cl-prog > i");
      if (bar && dur && !bar._drag) bar.style.transform = "scaleX(" + Math.min(1, t / dur) + ")";
    }
    function finishWatch() {
      if (!W) return;
      const w = W; W = null;
      if (w.secs < 0.25 && !w.done) return;
      const c = P.items.find((x) => x.id === w.id);
      const dur = (c && c.dur) || 0;
      sb.rpc("clip_view", { p_clip: w.id, p_secs: Math.round(w.secs * 10) / 10, p_done: w.done, p_skip: !w.done && w.secs < 1.5 && dur > 4, p_nope: false }).then(() => {}, () => {});
    }
    P.flush = finishWatch;

    function setActive(i) {
      if (i === P.idx || i < 0 || i >= P.items.length) return;
      finishWatch();
      const old = videoAt(P.idx);
      if (old) old.pause();
      const os = P.slides[P.idx]; if (os) os.classList.remove("upaused", "wait");
      P.idx = i; P.upaused = false;
      W = { id: P.items[i].id, secs: 0, lastT: null, done: false, loops: 0 };
      muteBtn.hidden = soundOn;
      prepare(i, true).then((v) => {
        if (!v || P.idx !== i) return;
        try { if (v.currentTime > 0.3) v.currentTime = 0; } catch (e) {}
        playCur();
      });
      if (i + 1 < P.items.length) prepare(i + 1, true);
      if (i > 0) prepare(i - 1, false);
      if (i >= P.items.length - 3) loadMore();
      paintNav();
    }
    function go(i) {
      if (i < 0) return;
      if (i >= P.items.length) { if (P.done) { const e = feed.querySelector(".cl-slide.end"); if (e) e.scrollIntoView({ behavior: "smooth" }); } return; }
      const s = P.slides[i];
      feed.scrollTo({ top: s.offsetTop, behavior: motionOK() ? "smooth" : "auto" });
    }
    function paintNav() { navUp.disabled = P.idx <= 0; navDn.disabled = P.idx >= P.items.length - 1 && P.done; }
    P.go = (d) => go(P.idx + d);

    /* --- касания: один — пауза, два — лайк --- */
    let lastTap = 0, tapT = 0, tapXY = null;
    function tap(e, s) {
      if (e.target.closest("button, a, .cl-rail, .cl-cap, .cl-prog, .cl-err")) return;
      const now = Date.now(), i = P.slides.indexOf(s);
      if (i !== P.idx) return;
      if (now - lastTap < 300 && tapXY && Math.hypot(e.clientX - tapXY[0], e.clientY - tapXY[1]) < 70) {
        clearTimeout(tapT); lastTap = 0;
        burst(s, e.clientX, e.clientY);
        const c = s._c; if (!c.liked) like(c, true);
        return;
      }
      lastTap = now; tapXY = [e.clientX, e.clientY];
      clearTimeout(tapT);
      tapT = setTimeout(() => {
        if (!soundOn) { soundOn = true; applySound(); return; }   // первое касание без звука — включает звук
        P.upaused = !P.upaused;
        s.classList.toggle("upaused", P.upaused);
        const v = videoAt(P.idx);
        if (P.upaused) { if (v) v.pause(); } else playCur();
      }, 260);
    }
    function burst(s, x, y) {
      const r = s.getBoundingClientRect();
      const hrt = h("div", { class: "cl-heart", style: "left:" + (x - r.left) + "px;top:" + (y - r.top) + "px;--r:" + (Math.random() * 30 - 15) + "deg" }, sv("heart"));
      s.append(hrt);
      setTimeout(() => hrt.remove(), 850);
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (e) {}
    }
    // перемотка по полоске снизу
    function seekable(bar) {
      const at = (e) => { const r = bar.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
      bar.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        const v = videoAt(P.idx); if (!v || !v.duration) return;
        bar.setPointerCapture(e.pointerId); bar.classList.add("drag");
        const i = bar.querySelector("i"); i._drag = true;
        const move = (ev) => { const f = at(ev); i.style.transform = "scaleX(" + f + ")"; v.currentTime = f * v.duration; if (W) W.lastT = v.currentTime; };
        move(e);
        const up = () => { bar.classList.remove("drag"); i._drag = false; bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); bar.removeEventListener("pointercancel", up); };
        bar.addEventListener("pointermove", move); bar.addEventListener("pointerup", up); bar.addEventListener("pointercancel", up);
      });
      bar.addEventListener("click", (e) => e.stopPropagation());
    }

    /* --- снаружи --- */
    P.tick = () => {
      if (P.destroyed) return;
      const v = videoAt(P.idx);
      if (!v) return;
      if (!canPlay() || P.upaused) { if (!v.paused) v.pause(); }
      else if (!W && P.items[P.idx]) W = { id: P.items[P.idx].id, secs: 0, lastT: null, done: false, loops: 0 };   // вернулись на страницу — считаем просмотр заново
      if (!canPlay() || P.upaused) return;
      if (v.paused && v.getAttribute("src") && v.readyState >= 2) playCur();
    };
    P.pauseAll = () => { for (const v of pool) v.pause(); };
    P.remove = (id) => {
      const i = P.items.findIndex((x) => x.id === id);
      if (i < 0) return;
      const wasCur = i === P.idx;
      const s = P.slides[i];
      const v = videoAt(i); if (v) { v.pause(); v._i = -1; v._cid = 0; v.removeAttribute("src"); v.remove(); }
      for (const x of pool) if (x._i > i) x._i--;
      io.unobserve(s); s.remove();
      P.items.splice(i, 1); P.slides.splice(i, 1);
      if (i < P.idx) P.idx--;
      if (wasCur) { P.idx = -1; W = null; const n = Math.min(i, P.items.length - 1); if (n >= 0) { feed.scrollTop = P.slides[n].offsetTop; setActive(n); } }
      if (!P.items.length) { if (opts.more && !P.done) loadMore(); else if (opts.empty) root.append(opts.empty()); else if (opts.onEmpty) opts.onEmpty(); }
    };
    P.destroy = () => {
      finishWatch();
      P.destroyed = true;
      io.disconnect();
      listeners.delete(onClip);
      players.delete(P);
      for (const v of pool) { v.pause(); v.removeAttribute("src"); try { v.load(); } catch (e) {} }
      root.remove();
    };
    P.current = () => P.items[P.idx];
    P.root = root;
    players.add(P);

    if (opts.items && opts.items.length) {
      append(opts.items);
      const st = Math.min(Math.max(opts.start || 0, 0), P.items.length - 1);
      requestAnimationFrame(() => { feed.scrollTop = P.slides[st].offsetTop; setActive(st); });
      if (opts.more && st >= P.items.length - 3) loadMore();
    } else loadMore();
    P.sound();
    return P;
  }

  /* ---------- действия с клипом ---------- */
  async function like(c, on) {
    const prev = { liked: c.liked, likes: c.likes };
    c.liked = on; c.likes = Math.max(0, c.likes + (on ? 1 : -1));
    emit(c);
    if (on) for (const s of document.querySelectorAll(".cl-slide")) if (s._c && s._c.id === c.id) { const b = s.querySelector(".lk"); if (b) { b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); } }
    try { const n = await rpc("clip_like", { p_clip: c.id, p_on: on }); if (n != null) c.likes = n; emit(c); }
    catch (e) { Object.assign(c, prev); emit(c); toast(errText(e)); }
  }
  async function save(c, on) {
    const prev = { saved: c.saved, saves: c.saves };
    c.saved = on; c.saves = Math.max(0, c.saves + (on ? 1 : -1));
    emit(c);
    try { const n = await rpc("clip_save", { p_clip: c.id, p_on: on }); if (n != null) c.saves = n; emit(c); toast(on ? T("Сохранено — клип есть в вашем профиле, вкладка «Сохранённые»") : T("Убрано из сохранённых")); }
    catch (e) { Object.assign(c, prev); emit(c); toast(errText(e)); }
  }
  async function follow(c, on) {
    const uid = c.user_id;
    for (const p of players) for (const x of p.items) if (x.user_id === uid) x.following = on;
    emit(Object.assign({}, c, { following: on, _fol: true }));
    try {
      await rpc("follow_user", { p_user: uid, p_on: on });
      toast(on ? T("Вы подписались на @") + ((c.author && c.author.username) || "") : T("Подписка отменена"));
    } catch (e) {
      for (const p of players) for (const x of p.items) if (x.user_id === uid) x.following = !on;
      emit(Object.assign({}, c, { following: !on, _fol: true }));
      toast(errText(e));
    }
  }
  const clipLink = (c) => SITE.replace(/\/?$/, "/") + "clip-" + c.id;
  function shareText(c) {
    const a = c.author || {};
    const cap = (c.caption || "").replace(/\s+/g, " ").trim();
    return "🎬 " + T("Клип") + " @" + (a.username || "") + (cap ? ": " + (cap.length > 140 ? cap.slice(0, 140) + "…" : cap) : "") + "\n" + clipLink(c);
  }
  function bump(c) { c.shares++; emit(c); sb.rpc("clip_shared", { p_clip: c.id }).then(() => {}, () => {}); }
  function shareMenu(c, btn) {
    const r = btn.getBoundingClientRect();
    const items = [
      ctxItem("send", T("Отправить в чат"), () => { bump(c); shareTextToChat(shareText(c)); }),
      ctxItem("link", T("Скопировать ссылку"), () => { bump(c); copyText(clipLink(c), T("Ссылка скопирована")); }),
    ];
    if (navigator.share) items.push(ctxItem("share", T("Поделиться…"), () => { navigator.share({ title: "Mestario Clips", text: shareText(c).split("\n")[0], url: clipLink(c) }).then(() => bump(c), () => {}); }));
    placeCtx(h("div", { class: "ctx", role: "menu", "aria-label": T("Поделиться") }, ...items), Math.max(8, r.left - 200), r.top - 40);
  }
  function moreMenu(c, btn, P) {
    const r = btn.getBoundingClientRect(), mine = c.user_id === me(), items = [];
    if (!mine) items.push(ctxItem("eyeoff", T("Не интересно"), async () => {
      try { await rpc("clip_view", { p_clip: c.id, p_secs: 0, p_done: false, p_skip: false, p_nope: true }); } catch (e) {}
      toast(T("Понятно — будем показывать меньше клипов этого автора"));
      if (P) P.remove(c.id);
    }));
    if (c.user_id !== me() && c.following) items.push(ctxItem("users", T("Отписаться от @") + ((c.author && c.author.username) || ""), () => follow(c, false)));
    items.push(ctxItem("link", T("Скопировать ссылку"), () => copyText(clipLink(c), T("Ссылка скопирована"))));
    if (mine) items.push(ctxItem("pen", T("Изменить"), () => openEdit(c)));
    if (!mine) items.push(ctxItem("warn", T("Пожаловаться"), () => openReport({ kind: "clip", message: c.id, label: T("Клип @") + ((c.author && c.author.username) || "") + (c.caption ? ": " + c.caption.slice(0, 100) : "") }), true));
    if (isAdm() && !mine) items.push(ctxItem("eyeoff", c.hidden ? T("Вернуть в ленту (админ)") : T("Скрыть из ленты (админ)"), async () => {
      try { await rpc("clip_hide", { p_clip: c.id, p_on: !c.hidden }); c.hidden = !c.hidden; toast(c.hidden ? T("Клип скрыт из ленты") : T("Клип снова в ленте")); if (c.hidden && P && P === main) P.remove(c.id); }
      catch (e) { toast(errText(e)); }
    }, true));
    if (mine || isAdm()) items.push(ctxItem("trash", mine ? T("Удалить") : T("Удалить (админ)"), () => removeClip(c), true));
    placeCtx(h("div", { class: "ctx", role: "menu", "aria-label": T("Ещё") }, ...items), Math.max(8, r.left - 220), Math.max(8, r.top - items.length * 44));
  }
  async function removeClip(c) {
    if (!confirm(T("Удалить этот клип? Вернуть его не получится."))) return;
    try {
      const paths = await rpc("clip_delete", { p_clip: c.id });
      if (paths && paths.path) sb.storage.from("clips").remove([paths.path]).then(() => {}, () => {});
      if (paths && paths.cover) sb.storage.from("clip_covers").remove([paths.cover]).then(() => {}, () => {});
      urls.delete(c.id);
      for (const p of [...players]) p.remove(c.id);
      toast(T("Клип удалён"));
      if (profileCtx) profileCtx.reload();
    } catch (e) { toast(errText(e)); }
  }

  /* ---------- комментарии ---------- */
  const sheet = h("dialog", { class: "cl-sheet cl-keep", "aria-label": T("Комментарии") });
  document.body.append(sheet);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });
  let cs = null;   // { c, sort, replyTo }
  function openComments(c) {
    cs = { c, sort: "top", replyTo: null };
    const title = h("h3", {}, c.allow_comments ? T("Комментарии") + (c.comments ? " · " + cnum(c.comments) : "") : T("Комментарии"));
    const seg = h("div", { class: "seg", role: "tablist" },
      h("button", { type: "button", role: "tab", "aria-checked": "true", onclick: () => setSort("top") }, T("Популярные")),
      h("button", { type: "button", role: "tab", "aria-checked": "false", onclick: () => setSort("new") }, T("Новые")));
    const list = h("div", { class: "cl-coms" });
    const input = h("textarea", { class: "input", rows: "1", maxlength: "1000", placeholder: c.allow_comments ? T("Добавить комментарий…") : T("Комментарии отключены"), disabled: !c.allow_comments && c.user_id !== me() ? true : null });
    const replying = h("div", { class: "cl-replying", hidden: true });
    const send = h("button", { class: "btn", type: "button", disabled: true }, T("Отправить"));
    input.addEventListener("input", () => { send.disabled = !input.value.trim(); input.style.height = "auto"; input.style.height = Math.min(120, input.scrollHeight) + "px"; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !phoneLayout()) { e.preventDefault(); send.click(); } });
    send.addEventListener("click", async () => {
      const text = input.value.trim(); if (!text || send._busy) return;
      send._busy = true; send.disabled = true;
      try {
        const parent = cs.replyTo ? cs.replyTo.id : null;
        const k = await rpc("clip_comment", { p_clip: c.id, p_body: text, p_parent: parent });
        input.value = ""; input.style.height = "";
        c.comments++; emit(c);
        title.textContent = T("Комментарии") + " · " + cnum(c.comments);
        const row = comRow(k, !!parent);
        row.classList.add("fresh");
        list.querySelector(".cl-note") && list.replaceChildren();
        if (parent) {
          const pr = list.querySelector('[data-k="' + parent + '"]') || list.querySelector('[data-k="' + (cs.replyTo.parent_id || 0) + '"]');
          let box = pr && pr.nextElementSibling && pr.nextElementSibling.classList.contains("cl-reps") ? pr.nextElementSibling : null;
          if (!box && pr) { box = h("div", { class: "cl-reps" }); pr.after(box); }
          if (pr && pr.classList.contains("rep")) pr.after(row);
          else if (box) box.append(row); else list.prepend(row);
        } else list.prepend(row);
        row.scrollIntoView({ block: "nearest", behavior: "smooth" });
        setReply(null);
      } catch (e) { toast(errText(e)); }
      finally { send._busy = false; send.disabled = !input.value.trim(); }
    });
    function setReply(k) {
      cs.replyTo = k;
      replying.hidden = !k;
      if (k) {
        replying.replaceChildren(h("span", {}, T("Ответ ") + "@" + ((k.author && k.author.username) || "")), h("button", { type: "button", "aria-label": T("Отмена"), onclick: () => setReply(null) }, "×"));
        if (!input.value.trim()) input.value = "@" + ((k.author && k.author.username) || "") + " ";
        input.focus();
        send.disabled = !input.value.trim();
      }
    }
    function setSort(s) {
      cs.sort = s;
      for (const b of seg.children) b.setAttribute("aria-checked", String((b === seg.children[0]) === (s === "top")));
      load();
    }
    function comRow(k, isRep) {
      const a = k.author || {};
      const mine = a.id === me(), owner = c.user_id === me();
      const lk = h("button", { class: "cl-clk" + (k.liked ? " on" : ""), type: "button", "aria-label": T("Нравится") }, sv("heart"), h("span", {}, k.likes ? cnum(k.likes) : ""));
      lk.addEventListener("click", async () => {
        const on = !k.liked; k.liked = on; k.likes += on ? 1 : -1;
        lk.classList.toggle("on", on); lk.lastChild.textContent = k.likes ? cnum(k.likes) : "";
        try { k.likes = await rpc("clip_comment_like", { p_id: k.id, p_on: on }); lk.lastChild.textContent = k.likes ? cnum(k.likes) : ""; }
        catch (e) { k.liked = !on; k.likes += on ? -1 : 1; lk.classList.toggle("on", !on); lk.lastChild.textContent = k.likes ? cnum(k.likes) : ""; toast(errText(e)); }
      });
      const acts = h("div", { class: "cl-ca" });
      if (c.allow_comments || owner) acts.append(h("button", { type: "button", onclick: () => setReply(k) }, T("Ответить")));
      acts.append(h("button", { type: "button", "aria-label": T("Ещё"), onclick: (e) => {
        const r = e.currentTarget.getBoundingClientRect(), its = [];
        its.push(ctxItem("copy", T("Копировать текст"), () => copyText(k.body, T("Скопировано"))));
        if (owner && !isRep) its.push(ctxItem("pin", k.pinned ? T("Открепить") : T("Закрепить"), async () => {
          try { await rpc("clip_comment_pin", { p_clip: c.id, p_id: k.pinned ? null : k.id }); c.pinned_comment = k.pinned ? null : k.id; load(); } catch (x) { toast(errText(x)); }
        }));
        if (!mine) its.push(ctxItem("warn", T("Пожаловаться"), () => openReport({ kind: "clip_comment", message: k.id, label: T("Комментарий @") + (a.username || "") + ": " + k.body.slice(0, 100) }), true));
        if (mine || owner || isAdm()) its.push(ctxItem("trash", T("Удалить"), async () => {
          try {
            await rpc("clip_comment_delete", { p_id: k.id });
            const gone = 1 + (isRep ? 0 : Number(k.replies) || 0);
            c.comments = Math.max(0, c.comments - gone); emit(c);
            title.textContent = T("Комментарии") + (c.comments ? " · " + cnum(c.comments) : "");
            const nx = row.nextElementSibling; if (!isRep && nx && nx.classList.contains("cl-reps")) nx.remove();
            if (!isRep && nx && nx.classList.contains("cl-more-reps")) nx.remove();
            row.remove();
          } catch (x) { toast(errText(x)); }
        }, true));
        placeCtx(h("div", { class: "ctx", role: "menu" }, ...its), Math.max(8, r.left - 60), r.top - its.length * 44);
      } }, "•••"));
      const row = h("div", { class: "cl-com" + (isRep ? " rep" : ""), "data-k": k.id },
        h("button", { class: "cl-cav", type: "button", onclick: () => openAuthor(a) }, avOf(a, isRep ? "sm" : null)),
        h("div", {},
          h("div", { class: "cl-cn" }, h("b", { onclick: () => openAuthor(a) }, a.display_name || a.username || ""), tickFor(a),
            a.id === c.user_id ? h("span", { class: "cl-own" }, T("автор")) : null,
            k.pinned ? h("span", { class: "cl-pinl" }, "📌 " + T("Закреплён")) : null,
            h("span", {}, "· " + ago(k.created_at))),
          h("div", { class: "cl-ctx" }, ...rich(k.body, (t) => { sheet.close(); openSearch(t); })),
          acts),
        lk);
      return row;
    }
    function repliesBtn(k, row) {
      if (!k.replies) return null;
      const b = h("button", { class: "cl-more-reps", type: "button" }, "— " + T("Ответы: ") + k.replies);
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          const reps = await rpc("clip_comments_list", { p_clip: c.id, p_sort: "new", p_parent: k.id, p_after: 0, p_limit: 60 });
          const box = h("div", { class: "cl-reps" }, ...(reps || []).map((x) => comRow(x, true)));
          b.replaceWith(box);
        } catch (e) { b.disabled = false; toast(errText(e)); }
      });
      return b;
    }
    let loaded = 0, more = null;
    async function load(next) {
      if (!next) { loaded = 0; list.replaceChildren(h("div", { class: "cl-note" }, T("Загружаем…"))); }
      try {
        const rows = await rpc("clip_comments_list", { p_clip: c.id, p_sort: cs.sort, p_parent: null, p_after: loaded, p_limit: 30 }) || [];
        if (!next) list.replaceChildren();
        if (more) { more.remove(); more = null; }
        loaded += rows.length;
        for (const k of rows) { const r = comRow(k, false); list.append(r); const rb = repliesBtn(k, r); if (rb) list.append(rb); }
        if (!loaded) list.replaceChildren(h("div", { class: "cl-note" }, c.allow_comments ? T("Пока нет комментариев. Будьте первым!") : T("Автор отключил комментарии")));
        if (rows.length === 30) { more = h("button", { class: "cl-more-reps", type: "button", style: "margin-left:14px", onclick: () => load(true) }, T("Показать ещё")); list.append(more); }
      } catch (e) { list.replaceChildren(h("div", { class: "cl-note" }, errText(e))); }
    }
    const foot = h("div", { class: "cl-foot" }, replying, h("div", { class: "cl-inrow" }, input, send));
    sheet.replaceChildren(
      h("div", { class: "cl-sh-head" }, title, seg, h("button", { class: "icon-btn", type: "button", "aria-label": T("Закрыть"), onclick: () => sheet.close() }, sv("x"))),
      list, foot);
    sheet.showModal();
    load();
  }

  /* ---------- главная страница: шапка, лента ---------- */
  let main = null, mode = "foryou";
  const seen = { foryou: new Set(), following: new Set() };
  const modeBtns = {};
  const myAv = h("button", { class: "cl-ib", type: "button", "aria-label": T("Мои клипы"), onclick: () => openAuthor(state.profile) });
  const top = h("div", { class: "cl-top" },
    myAv,
    h("div", { class: "cl-modes", role: "tablist" },
      (modeBtns.foryou = h("button", { type: "button", role: "tab", "aria-selected": "true", onclick: () => setMode("foryou") }, T("Для вас"))),
      (modeBtns.following = h("button", { type: "button", role: "tab", "aria-selected": "false", onclick: () => setMode("following") }, T("Подписки")))),
    h("button", { class: "cl-ib", type: "button", "aria-label": T("Поиск"), onclick: () => openSearch("") }, icon("find")),
    h("button", { class: "cl-ib plus", type: "button", "aria-label": T("Новый клип"), onclick: (e) => pickVideo(e.currentTarget) }, icon("plus")));
  function setMode(m) {
    if (m === mode && main) { main.go(-main.idx); return; }
    mode = m;
    for (const k in modeBtns) modeBtns[k].setAttribute("aria-selected", String(k === m));
    paintMain(true);
  }
  function emptyNode() {
    const fol = mode === "following";
    return h("div", { class: "cl-empty" },
      h("div", { class: "ico" }, icon("clips")),
      h("h3", {}, fol ? T("Пока пусто") : T("Здесь будут клипы")),
      h("p", {}, fol ? T("Подпишитесь на авторов — их новые клипы появятся здесь.") : T("Пока никто не опубликовал клип. Снимите первый — его увидят все в Mestario!")),
      fol ? h("button", { class: "btn", type: "button", onclick: () => setMode("foryou") }, T("Смотреть «Для вас»"))
        : h("button", { class: "btn", type: "button", onclick: (e) => pickVideo(e.currentTarget) }, T("Опубликовать клип")));
  }
  let host = null;
  function paintMain(reset) {
    if (!host) return;
    if (serverPaused && !isAdm()) {
      if (main) { main.destroy(); main = null; }
      host.replaceChildren(h("div", { class: "cl-paused" }, h("div", { class: "cl-empty", style: "position:static;padding:0" },
        h("div", { class: "ico" }, icon("clips")), h("h3", {}, T("Клипы на паузе")),
        h("p", {}, T("Сейчас клипы временно недоступны. Администраторы уже знают — скоро всё заработает.")))), top);
      return;
    }
    if (main && !reset) return;
    if (main) main.destroy();
    host.replaceChildren();
    const m = mode;
    main = makePlayer({
      root: host, top,
      canPlay: () => pg.open && !blockingDialog(null),
      empty: emptyNode,
      more: async () => {
        const list = await rpc("clips_feed", { p_mode: m, p_seen: [...seen[m]].slice(-400), p_limit: 8 }) || [];
        for (const c of list) seen[m].add(c.id);
        return list;
      },
    });
  }
  // какие окна должны остановить видео: всё, кроме комментариев и меню
  function blockingDialog(except) {
    for (const d of document.querySelectorAll("dialog[open]")) {
      if (d === except || d.classList.contains("cl-keep")) continue;
      if (except && viewBelow.has(d)) continue;
      return true;
    }
    return false;
  }
  function onOpen() {
    pg.hidden = false;
    side && side.classList.add("in-clips");
    pg.classList.add("cl-on");
    if (!host) { host = h("div", { style: "position:absolute;inset:0" }); pg.append(host); }
    myAv.replaceChildren(avOf(state.profile, "sm"));
    sb.rpc("clips_state").then(({ data }) => { if (data && data.paused !== serverPaused) setPaused(!!data.paused); }, () => {});
    if (!main) paintMain(true);
    if (typeof flash === "function") flash(host, 400, "enter");
  }
  function onClose() {
    if (pg.hidden) return;
    pg.hidden = true;
    side && side.classList.remove("in-clips");
    if (main) { main.pauseAll(); main.flush(); }
    if (typeof paintTabs === "function") paintTabs();
  }
  pg.showModal = onOpen;
  pg.close = onClose;

  // общий «пульс»: останавливаем видео, когда открыто другое окно или вкладка свёрнута
  setInterval(() => { for (const p of players) p.tick(); }, 350);
  document.addEventListener("visibilitychange", () => { for (const p of players) { p.tick(); if (document.hidden) p.flush(); } });
  addEventListener("pagehide", () => { for (const p of players) p.flush(); });
  // клавиши на компьютере
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const p = view && view.open ? viewP : pg.open && !blockingDialog(null) ? main : null;
    if (!p) return;
    if (e.key === "ArrowDown" || e.key === "j" || e.key === "PageDown") { e.preventDefault(); p.go(1); }
    else if (e.key === "ArrowUp" || e.key === "k" || e.key === "PageUp") { e.preventDefault(); p.go(-1); }
    else if (e.key === "m") { soundOn = !soundOn; applySoundAll(); }
    else if (e.key === "l") { const c = p.current(); if (c) like(c, !c.liked); }
  });
  function applySoundAll() { for (const p of players) p.sound(); }

  /* ---------- просмотр отдельных клипов (профиль, поиск, ссылка) ---------- */
  const view = h("dialog", { class: "full cl-view", "aria-label": "Mestario Clips" });
  document.body.append(view);
  let viewP = null, viewBelow = new Set();
  view.addEventListener("close", () => { if (!view.open && viewP) { viewP.destroy(); viewP = null; } });
  view.addEventListener("cancel", () => {});
  function openViewer(items, start, more) {
    if (viewP) { viewP.destroy(); viewP = null; }
    viewBelow = new Set([...document.querySelectorAll("dialog[open]")].filter((d) => d !== view));
    view.replaceChildren();
    const close = h("button", { class: "cl-ib", type: "button", "aria-label": T("Закрыть"), onclick: () => view.close() }, icon("back"));
    const topV = h("div", { class: "cl-top" }, close, h("div", { style: "flex:1" }));
    // окно просмотра должно оказаться поверх всех: если оно уже открыто под другим окном — открываем заново
    if (view.open) window.__dlgCloseNow ? window.__dlgCloseNow(view) : view.close();
    viewBelow = new Set([...document.querySelectorAll("dialog[open]")].filter((d) => d !== view));
    view.showModal();
    viewP = makePlayer({ root: view, top: topV, items, start, more, canPlay: () => view.open && !blockingDialog(view), onEmpty: () => view.close() });
  }
  async function openClip(id) {
    try {
      const c = await rpc("clip_get", { p_id: Number(id) });
      if (!c) { toast(T("Клип недоступен: его удалили или скрыли")); return; }
      openViewer([c], 0, null);
    } catch (e) { toast(errText(e)); }
  }

  /* ---------- сетка клипов ---------- */
  function tile(c, onclick) {
    const badges = [];
    if (c.visibility === "me") badges.push(h("span", { title: T("Только я") }, icon("lock")));
    if (c.visibility === "followers") badges.push(h("span", { title: T("Для подписчиков") }, icon("users")));
    if (c.hidden) badges.push(h("span", { title: T("Скрыт из ленты") }, icon("eyeoff")));
    return h("button", { class: "cl-tile", type: "button", onclick },
      c.cover ? h("img", { src: coverUrl(c.cover), alt: "", loading: "lazy", decoding: "async" }) : null,
      h("span", { class: "cl-tv" }, sv("eye"), cnum(c.views)),
      badges.length ? h("span", { class: "cl-tb" }, ...badges) : null);
  }

  /* ---------- профиль: вкладка «Клипы» ---------- */
  let profileCtx = null;
  function profilePane(user, el) {
    if (!user || !el) return;
    const self = user.id === me();
    let kind = "own", items = [], done = false, busy = false;
    const stats = h("div", { class: "cl-pstats" });
    const btns = h("div", { class: "cl-pbtns" });
    const grid = h("div", { class: "cl-grid" });
    const moreB = h("button", { class: "btn ghost", type: "button", hidden: true, onclick: () => load(true) }, T("Показать ещё"));
    const kinds = self ? h("div", { class: "seg", role: "tablist" }, ...[["own", T("Мои")], ["likes", T("Понравились")], ["saved", T("Сохранённые")]].map(([k, t]) =>
      h("button", { type: "button", role: "tab", "aria-checked": String(k === "own"), onclick: (e) => { kind = k; for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-checked", String(b === e.currentTarget)); load(); } }, t))) : null;
    el.replaceChildren(h("div", { class: "cl-pane" }, stats, btns, kinds, grid, moreB));
    function paintStats(p) {
      stats.replaceChildren(
        h("div", {}, h("b", {}, cnum(p.followers)), h("span", {}, plural(p.followers, T("подписчик"), T("подписчика"), T("подписчиков")))),
        h("div", {}, h("b", {}, cnum(p.following)), h("span", {}, plural(p.following, T("подписка"), T("подписки"), T("подписок")))),
        h("div", {}, h("b", {}, cnum(p.likes)), h("span", {}, plural(p.likes, T("лайк"), T("лайка"), T("лайков")))));
      btns.replaceChildren();
      if (self) btns.append(h("button", { class: "btn", type: "button", onclick: (e) => pickVideo(e.currentTarget) }, "＋ " + T("Новый клип")));
      else btns.append(h("button", { class: "btn" + (p.i_follow ? " ghost" : ""), type: "button", onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { const np = await rpc("follow_user", { p_user: user.id, p_on: !p.i_follow }); paintStats(np); for (const pl of players) for (const x of pl.items) if (x.user_id === user.id) x.following = np.i_follow; }
        catch (x) { toast(errText(x)); b.disabled = false; }
      } }, p.i_follow ? T("Вы подписаны") : p.follows_me ? T("Подписаться в ответ") : T("Подписаться")));
    }
    async function load(next) {
      if (busy) return;
      busy = true;
      if (!next) { items = []; done = false; grid.replaceChildren(); }
      try {
        const rows = await rpc("clips_of", { p_user: user.id, p_kind: kind, p_before: next && items.length ? items[items.length - 1].id : null, p_limit: 30 }) || [];
        items = items.concat(rows);
        done = rows.length < 30;
        for (const c of rows) { const i = items.indexOf(c); grid.append(tile(c, () => openViewer(items.slice(), i, done ? null : moreFn()))); }
        if (!items.length) grid.replaceChildren(h("div", { class: "empty-note", style: "grid-column:1/-1" },
          kind === "likes" ? T("Здесь будут клипы, которые вам понравились") : kind === "saved" ? T("Сохраняйте клипы — они будут здесь") : self ? T("У вас пока нет клипов") : T("Пока нет клипов")));
      } catch (e) { grid.replaceChildren(h("div", { class: "empty-note", style: "grid-column:1/-1" }, errText(e))); }
      finally { busy = false; moreB.hidden = done; }
    }
    function moreFn() {
      return async (have) => {
        const last = have[have.length - 1];
        const rows = await rpc("clips_of", { p_user: user.id, p_kind: kind, p_before: last ? last.id : null, p_limit: 30 }) || [];
        return rows;
      };
    }
    rpc("clip_profile", { p_user: user.id }).then(paintStats, () => {});
    load();
    profileCtx = { reload: () => { if (el.isConnected) { rpc("clip_profile", { p_user: user.id }).then(paintStats, () => {}); load(); } } };
  }

  /* ---------- поиск ---------- */
  const sdlg = h("dialog", { class: "full cl-search", "aria-label": T("Поиск клипов") });
  document.body.append(sdlg);
  let sTimer = 0;
  function openSearch(q) {
    const input = h("input", { class: "input", type: "search", placeholder: T("Подпись, #хештег или @автор"), value: q || "", maxlength: "80", enterkeyhint: "search" });
    const res = h("div", { class: "cl-grid" });
    const note = h("div", { class: "hint" });
    const chips = h("div", { class: "cl-chips" });
    for (const t of ["#mestario", "#юмор", "#музыка", "#игры", "#спорт"]) chips.append(h("button", { type: "button", onclick: () => { input.value = t; run(); } }, t));
    async function run() {
      const v = input.value.trim();
      if (v.length < 2) { res.replaceChildren(); note.textContent = T("Введите хотя бы 2 символа"); chips.hidden = false; return; }
      chips.hidden = true; note.textContent = T("Ищем…");
      try {
        const rows = await rpc("clips_search", { p_q: v, p_limit: 45 }) || [];
        note.textContent = rows.length ? T("Найдено: ") + rows.length : T("Ничего не нашли");
        res.replaceChildren(...rows.map((c, i) => tile(c, () => openViewer(rows.slice(), i, null))));
      } catch (e) { note.textContent = errText(e); }
    }
    input.addEventListener("input", () => { clearTimeout(sTimer); sTimer = setTimeout(run, 350); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { clearTimeout(sTimer); run(); } });
    sdlg.replaceChildren(h("div", { class: "dlg" },
      h("div", { class: "cl-sr-head" }, h("button", { class: "icon-btn", type: "button", "aria-label": T("Назад"), onclick: () => sdlg.close() }, icon("back")), input),
      chips, note, res));
    if (!sdlg.open) sdlg.showModal();
    if (q) run(); else { note.textContent = T("Популярные темы:"); if (!phoneLayout()) input.focus(); }
  }

  /* ---------- публикация ---------- */
  const fileIn = h("input", { type: "file", accept: "video/*", hidden: true });
  const camIn = h("input", { type: "file", accept: "video/*", capture: "environment", hidden: true });
  document.body.append(fileIn, camIn);
  for (const inp of [fileIn, camIn]) inp.addEventListener("change", () => { const f = inp.files && inp.files[0]; inp.value = ""; if (f) startCompose(f); });
  function pickVideo(btn) {
    if (serverPaused) { toast(errText("paused")); return; }
    if (!phoneLayout()) { fileIn.click(); return; }
    const r = btn.getBoundingClientRect();
    placeCtx(h("div", { class: "ctx", role: "menu", "aria-label": T("Новый клип") },
      ctxItem("cam", T("Снять видео"), () => camIn.click()),
      ctxItem("image", T("Загрузить из галереи"), () => fileIn.click())), Math.max(8, r.left - 180), r.bottom + 6);
  }
  function meta(file) {
    return new Promise((res) => {
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "metadata";
      const u = URL.createObjectURL(file);
      const done = (ok) => { res(ok ? { w: v.videoWidth, h: v.videoHeight, dur: isFinite(v.duration) ? v.duration : 0 } : null); URL.revokeObjectURL(u); };
      v.onloadedmetadata = () => done(!!v.videoWidth);
      v.onerror = () => done(false);
      setTimeout(() => done(false), 15000);
      v.src = u;
    });
  }
  async function startCompose(file) {
    if (!/^video\//.test(file.type || "") && !/\.(mp4|mov|webm|m4v)$/i.test(file.name || "")) { toast(T("Выберите видео")); return; }
    const m0 = await meta(file);
    if (!m0) { toast(T("Не получилось открыть видео — попробуйте MP4")); return; }
    // пережимаем, если файл большой, не MP4/WebM или больше 1280 по длинной стороне: так видео быстрее грузится у всех
    const heavy = file.size > 15 * 1024 * 1024 || Math.max(m0.w, m0.h) > 1280 || !/^video\/(mp4|webm)$/.test(file.type || "");
    const out = await openMediaEditor(file, { maxDur: MAX_SECS, audio: true, force: heavy, bitrate: 2200000, title: T("Новый клип"), save: T("Далее") });
    if (!out) return;
    const m = await meta(out);
    if (!m) { toast(T("Не получилось открыть видео — попробуйте MP4")); return; }
    if (out.size > 50 * 1024 * 1024) { toast(T("Видео больше 50 МБ — обрежьте его или выберите короче")); return; }
    composeDlg(out, m);
  }
  const cdlg = h("dialog", { class: "full cl-compose", "aria-label": T("Новый клип") });
  document.body.append(cdlg);
  function composeDlg(file, m, edit) {
    const url = file ? URL.createObjectURL(file) : null;
    const vid = file ? h("video", { src: url, muted: true, loop: true, playsinline: true, autoplay: true }) : (edit && edit.cover ? h("img", { src: coverUrl(edit.cover), alt: "", style: "width:100%;height:100%;object-fit:contain" }) : null);
    if (file) vid.muted = true;
    const cap = h("textarea", { class: "input", maxlength: "1000", placeholder: T("Опишите клип… #хештеги и @упоминания"), rows: "4" });
    cap.value = edit ? edit.caption || "" : "";
    let vis = edit ? edit.visibility : "all";
    const visSeg = h("div", { class: "seg", role: "tablist" }, ...[["all", T("Все")], ["followers", T("Подписчики")], ["me", T("Только я")]].map(([k, t]) =>
      h("button", { type: "button", role: "tab", "aria-checked": String(k === vis), onclick: (e) => { vis = k; for (const b of visSeg.children) b.setAttribute("aria-checked", String(b === e.currentTarget)); } }, t)));
    const comT = h("input", { type: "checkbox" });
    comT.checked = edit ? !!edit.allow_comments : true;
    const covR = h("input", { type: "range", min: "0", max: String(Math.max(0.1, (m && m.dur) || 0.1)), step: "0.05", value: String(Math.min(0.5, ((m && m.dur) || 1) / 3)) });
    covR.addEventListener("input", () => { if (vid && vid.tagName === "VIDEO") { vid.pause(); vid.currentTime = Number(covR.value); } });
    covR.addEventListener("change", () => { if (vid && vid.tagName === "VIDEO") setTimeout(() => vid.play().catch(() => {}), 900); });
    const bar = h("div", { class: "cl-prog-bar", hidden: true }, h("i"));
    const status = h("div", { class: "hint" });
    const pub = h("button", { class: "btn", type: "button" }, edit ? T("Сохранить") : T("Опубликовать"));
    const close = () => { cdlg.close(); };
    cdlg.addEventListener("close", function once() { cdlg.removeEventListener("close", once); if (url) URL.revokeObjectURL(url); }, { once: true });
    pub.addEventListener("click", async () => {
      if (pub._busy) return;
      pub._busy = true; pub.disabled = true;
      try {
        if (edit) {
          const c = await rpc("clip_update", { p_clip: edit.id, p_caption: cap.value, p_visibility: vis, p_comments: comT.checked });
          Object.assign(edit, { caption: c.caption, visibility: c.visibility, allow_comments: c.allow_comments });
          for (const p of players) for (const s of p.root.querySelectorAll(".cl-slide")) if (s._c && s._c.id === edit.id) { const cp = s.querySelector(".cl-cap"); if (cp) cp.replaceChildren(...rich(edit.caption, openSearch)); }
          toast(T("Сохранено"));
          close();
          return;
        }
        await publish(file, m, { caption: cap.value, vis, comments: comT.checked, coverAt: Number(covR.value), vid, bar, status });
        toast(T("Клип опубликован!"));
        close();
        if (profileCtx) profileCtx.reload();
      } catch (e) {
        status.textContent = errText(e);
        bar.hidden = true;
      } finally { pub._busy = false; pub.disabled = false; }
    });
    const prev = h("div", { class: "cl-cp-prev" }, vid);
    cdlg.replaceChildren(h("div", { class: "dlg" },
      h("div", { class: "cl-cp-head" }, h("button", { class: "icon-btn", type: "button", "aria-label": T("Назад"), onclick: close }, icon("back")), h("h2", {}, edit ? T("Изменить клип") : T("Новый клип")), h("span", { style: "width:40px" })),
      h("div", { class: "cl-cp-body" },
        h("div", { style: "display:grid;gap:10px" }, prev, file ? h("label", { class: "cl-cp-cover" }, h("span", { class: "set-label", style: "margin:0" }, T("Обложка — выберите кадр")), covR) : null),
        h("div", { class: "cl-cp-form" },
          h("label", { class: "field" }, h("span", {}, T("Описание")), cap),
          h("div", { class: "set-label", style: "margin:0" }, T("Кто может смотреть")), visSeg,
          h("label", { class: "toggle" }, h("span", {}, T("Разрешить комментарии")), comT),
          file ? h("div", { class: "hint" }, T("Клип увидят в ленте «Для вас». Не публикуйте чужие видео и то, что нарушает правила Mestario.")) : null,
          bar, status, h("div", { class: "actions" }, pub)))));
    if (!cdlg.open) cdlg.showModal();
  }
  function openEdit(c) { composeDlg(null, null, c); }
  async function grabCover(vid, at) {
    if (!vid || vid.tagName !== "VIDEO") return null;
    vid.pause();
    await new Promise((r) => { const t = setTimeout(r, 2500); vid.addEventListener("seeked", () => { clearTimeout(t); r(); }, { once: true }); vid.currentTime = Math.min(at, Math.max(0, (vid.duration || at) - 0.05)); });
    const W = 540, Hh = Math.round(W * (vid.videoHeight / Math.max(1, vid.videoWidth)));
    const cv = document.createElement("canvas"); cv.width = W; cv.height = Math.min(Hh, 1400);
    cv.getContext("2d").drawImage(vid, 0, 0, cv.width, cv.height);
    let b = await new Promise((r) => cv.toBlob(r, "image/webp", 0.8));
    if (!b || b.type !== "image/webp" || b.size > 500 * 1024) b = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.8));
    return b;
  }
  function putFile(url, file, onProg) {
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest();
      x.open("PUT", url);
      x.setRequestHeader("x-upsert", "false");
      x.setRequestHeader("apikey", SUPABASE_KEY);
      x.upload.onprogress = (e) => { if (e.lengthComputable) onProg(e.loaded / e.total); };
      x.onload = () => (x.status >= 200 && x.status < 300 ? res() : rej(new Error(x.status + " " + (x.responseText || "").slice(0, 200))));
      x.onerror = () => rej(new Error("network"));
      const fd = new FormData();
      fd.append("cacheControl", "31536000");
      fd.append("", file);
      x.send(fd);
    });
  }
  async function publish(file, m, o) {
    const uid = me();
    const type = /webm/.test(file.type) ? "video/webm" : /quicktime/.test(file.type) ? "video/quicktime" : "video/mp4";
    const ext = type === "video/webm" ? "webm" : type === "video/quicktime" ? "mov" : "mp4";
    const path = uid + "/" + randomId() + "." + ext;
    const body = file.type === type ? file : new File([file], "clip." + ext, { type });
    o.bar.hidden = false;
    const setP = (f) => { o.bar.firstChild.style.width = Math.round(f * 100) + "%"; o.status.textContent = T("Загружаем видео… ") + Math.round(f * 100) + "%"; };
    setP(0);
    // обложка — кадр, который выбрали
    let cover = null;
    try {
      const cb = await grabCover(o.vid, o.coverAt);
      if (cb) {
        const cp = uid + "/" + randomId() + (cb.type === "image/webp" ? ".webp" : ".jpg");
        const up = await sb.storage.from("clip_covers").upload(cp, cb, { contentType: cb.type, cacheControl: "31536000" });
        if (!up.error) cover = cp;
      }
    } catch (e) {}
    const su = await sb.storage.from("clips").createSignedUploadUrl(path);
    if (su.error || !su.data) {
      if (/paused|security|row-level/i.test(String(su.error && su.error.message))) throw new Error("paused");
      const up = await sb.storage.from("clips").upload(path, body, { contentType: type, cacheControl: "31536000" });
      if (up.error) throw up.error;
    } else await putFile(su.data.signedUrl, body, setP);
    setP(1);
    o.status.textContent = T("Публикуем…");
    try {
      return await rpc("clip_create", { p_path: path, p_cover: cover, p_caption: o.caption, p_w: m.w, p_h: m.h, p_dur: Math.round(m.dur * 100) / 100, p_visibility: o.vis, p_comments: o.comments });
    } catch (e) {
      sb.storage.from("clips").remove([path]).then(() => {}, () => {});
      if (cover) sb.storage.from("clip_covers").remove([cover]).then(() => {}, () => {});
      throw e;
    }
  }

  /* ---------- админка: трафик и пауза ---------- */
  (function adminTab() {
    const tabs = document.getElementById("adTabs"), dlgA = document.getElementById("dlgAdmin");
    if (!tabs || !dlgA) return;
    const btn = h("button", { type: "button", role: "tab", "data-tab": "clips", "aria-checked": "false" }, T("Клипы"));
    tabs.append(btn);
    const pane = h("div", { "data-pane": "clips", class: "cl-adm", hidden: true });
    const anchor = dlgA.querySelector("[data-pane]");
    anchor.parentNode.insertBefore(pane, anchor);
    const gb = (n) => (Number(n) / 1e9).toLocaleString(en() ? "en" : "ru", { maximumFractionDigits: n >= 1e10 ? 1 : 2 }) + T(" ГБ");
    async function act(a, label) {
      if (!confirm(label)) return;
      try { paint(await rpc("clips_admin_set", { p_action: a })); toast(T("Готово")); }
      catch (e) { toast(errText(e)); }
    }
    function paint(s) {
      if (!s) return;
      setPaused(!!s.paused);
      const f = s.limit ? Math.min(1, s.served / s.limit) : 0;
      pane.replaceChildren(
        h("div", { class: "hint" }, T("Трафик видео Клипов считается при каждом просмотре. На 80 % админам приходит предупреждение, на 100 % Клипы встают на паузу — смотреть и публиковать нельзя, пока вы не решите здесь. Чаты и файлы в этот счётчик не входят.")),
        h("div", { class: "cl-meter" + (f >= 1 ? " full" : f >= 0.8 ? " hot" : "") }, h("i", { style: "width:" + Math.round(f * 100) + "%" })),
        h("div", { class: "cl-kv" },
          h("span", {}, T("Трафик видео")), h("span", {}, gb(s.served) + " / " + gb(s.limit) + " (" + Math.round(f * 100) + " %)"),
          h("span", {}, T("Состояние")), h("span", { style: s.paused ? "color:#ff3b30" : "" }, s.paused ? T("на паузе") : T("работают")),
          h("span", {}, T("Счётчик с")), h("span", {}, new Date(s.since).toLocaleDateString(en() ? "en-GB" : "ru-RU")),
          h("span", {}, T("Клипов")), h("span", {}, String(s.clips) + T(" (за сутки: ") + s.today + ")"),
          h("span", {}, T("Видео хранится")), h("span", {}, gb(s.stored)),
          h("span", {}, T("Просмотров")), h("span", {}, cnum(s.views))),
        h("div", { class: "actions" },
          h("button", { class: "btn", type: "button", onclick: () => act("continue", T("Продлить предел ещё на 100 ГБ и снять паузу? Дополнительный трафик сверх тарифа Supabase платный.")) }, T("Продолжить (+100 ГБ)")),
          h("button", { class: "btn ghost", type: "button", onclick: () => act("reset", T("Обнулить счётчик трафика (например, с новым месяцем)? Предел снова 100 ГБ.")) }, T("Сбросить счётчик")),
          s.paused ? h("button", { class: "btn ghost", type: "button", onclick: () => act("resume", T("Снять паузу, не меняя предел?")) }, T("Снять паузу"))
            : h("button", { class: "btn ghost danger", type: "button", onclick: () => act("pause", T("Поставить Клипы на паузу для всех?")) }, T("Поставить на паузу"))));
    }
    async function load() {
      pane.replaceChildren(h("div", { class: "hint" }, T("Загружаем…")));
      try { paint(await rpc("clips_admin_stats")); } catch (e) { pane.replaceChildren(h("div", { class: "hint" }, errText(e))); }
    }
    tabs.addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b && b.dataset.tab === "clips") load(); });
  })();

  window.MClips = {
    open: onOpen, close: onClose, isOpen: () => !pg.hidden,
    openClip, profilePane, openViewer,
    refreshMe: () => myAv.replaceChildren(avOf(state.profile, "sm")),
  };
  // если вкладку открыли, пока файл грузился
  if (!pg.hidden) onOpen();
})();
