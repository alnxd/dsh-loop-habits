/**
 * Browser half of the Loop Habit Tracker bundle.
 *
 * Registers two slots under one id:
 *   - `sidebar.panellist` (id `loop-habits`): the ring glyph in the left sidebar;
 *     a small dot marks that today is still open.
 *   - `main` (key `loop-habits`): the panel. It lists habits with a 7-day strip
 *     (tap a day to check in), and a detail view with the Loop score chart, the
 *     weekly history bars, a six-month calendar and the best streaks.
 *
 * All Loop arithmetic happens in the Host (`engine.js`), so the panel only
 * renders the snapshot and posts actions; the Host answers with a fresh snapshot
 * (and the affected habit's detail), which keeps the score, streaks, intervals
 * and the agent tools in exact agreement.
 *
 * @module dsh-loop-habits/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-loop-habits',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useMemo, useRef, useState, useSyncExternalStore } = React;

    const NS = 'loop-habits';
    const PANEL_ID = 'loop-habits';
    const STATE_PATH = 'dsh-loop-habits/state';
    const ACTION_PATH = 'dsh-loop-habits/action';
    const HABIT_PATH = 'dsh-loop-habits/habit';
    const REFRESH_MS = 15000;
    const MAX_NAME = 80;
    const MAX_QUESTION = 200;

    /** Loop's palette (PaletteColor.toCsvColor), indices 0-19. */
    const PALETTE = [
      '#D32F2F', '#E64A19', '#F57C00', '#FF8F00', '#F9A825', '#AFB42B',
      '#7CB342', '#388E3C', '#00897B', '#00ACC1', '#039BE5', '#1976D2',
      '#303F9F', '#5E35B1', '#8E24AA', '#D81B60', '#5D4037', '#303030',
      '#757575', '#AAAAAA',
    ];
    const COLOR_CHOICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    const COLOR_NAMES = {
      zh: ['红色', '深橙', '橙色', '琥珀', '黄色', '青柠', '浅绿', '绿色', '青色', '青蓝', '浅蓝', '蓝色', '靛蓝', '深紫', '紫色', '粉色'],
      en: ['Red', 'Deep orange', 'Orange', 'Amber', 'Yellow', 'Lime', 'Light green', 'Green', 'Teal', 'Cyan', 'Light blue', 'Blue', 'Indigo', 'Deep purple', 'Purple', 'Pink'],
    };
    const VALUE = { UNKNOWN: -1, NO: 0, AUTO: 1, YES: 2, SKIP: 3 };
    const DEFAULT_SETTINGS = { sidebarBadge: true, badgeAnimation: true };
    const EMPTY_SNAPSHOT = { version: 1, today: '', habits: [], doneToday: 0, activeCount: 0, settings: DEFAULT_SETTINGS };
    const HABIT_MISSING = '@habit-missing';

    /* ------------------------------------------------------------------ *
     * Locale dictionaries
     * ------------------------------------------------------------------ */

    const ZH = {
      'sidebarLabel': 'Loop 习惯',
      'title': 'Loop 习惯',
      'subtitle': '{date} · 今日 {done}/{total}',
      'add': '新建习惯',
      'refresh': '刷新',
      'loading': '正在读取…',
      'emptyTitle': '还没有习惯',
      'emptyHint': '新建一个习惯，每天点一下就算打卡。评分和连续天数按 Loop Habit Tracker 的算法计算。',
      'emptyAction': '新建第一个习惯',
      'todayDone': '今日已打卡',
      'todayOpen': '今天还没打卡',
      'streak': '连续 {n} 天',
      'streakNone': '还没有连续记录',
      'currentStreak': '当前连续',
      'freqDaily': '每天',
      'freqPerWeek': '每周 {n} 次',
      'freqEveryDays': '每 {d} 天 {n} 次',
      'score': '评分',
      'monthChange': '近 30 天',
      'yearChange': '近一年',
      'total': '累计打卡',
      'scoreTitle': '评分走势',
      'historyTitle': '每周打卡',
      'calendarTitle': '历史日历',
      'calendarHint': '点某一天可以补记：完成 → 跳过 → 未完成 → 完成。未来日期不能修改。',
      'bestStreaks': '最佳连续',
      'noStreaks': '还没有连续记录。',
      'back': '返回',
      'edit': '编辑',
      'archive': '归档',
      'unarchive': '取消归档',
      'delete': '删除',
      'deleteConfirm': '删除「{name}」？它的全部打卡记录会一起删除，且无法恢复。',
      'deleteYes': '确认删除',
      'cancel': '取消',
      'save': '保存',
      'nameLabel': '习惯名称',
      'namePlaceholder': '例如：每天读书 20 分钟',
      'questionLabel': '提示语（可选）',
      'questionPlaceholder': '例如：今天读书了吗？',
      'scheduleLabel': '频率',
      'custom': '自定义',
      'timesLabel': '次数',
      'daysLabel': '每几天',
      'timesUnit': '次',
      'daysUnit': '天',
      'colorLabel': '颜色',
      'createTitle': '新建习惯',
      'editTitle': '编辑习惯',
      'stateDone': '已完成',
      'stateMissed': '未完成',
      'stateSkipped': '已跳过',
      'stateOpen': '未记录',
      'legendDone': '完成',
      'legendMissed': '未完成',
      'legendSkipped': '跳过',
      'legendOpen': '未记录',
      'saved': '已保存',
      'saving': '正在保存…',
      'unsaved': '未保存',
      'noActiveHabits': '没有进行中的习惯；下面是已归档的习惯。',
      'habitMissing': '这个习惯不存在，或已在别处被删除。',
      'loadFailed': '读取失败：{message}',
      'actionFailed': '操作失败：{message}',
      'retry': '重试',
      'weekTitle': '近 7 天',
      'weekHint': '点某一天切换状态',
      'daysCount': '{n} 天',
      'archived': '已归档',
      'ariaHabit': '打开 {name} 的详情',
      'ariaDay': '{day}：{state}',
      'ariaScore': '评分 {percent}%',
      'close': '关闭',
      'range26': '近 26 周',
      'weekday': '一,二,三,四,五,六,日',
      'noData': '还没有打卡记录。',
      'pickColor': '选择颜色',
      'settings': '设置',
      'settingBadge': '侧栏提醒',
      'settingBadgeHint': '今天还有习惯没打卡时，在图标右上角显示红色角标。',
      'settingAnimation': '角标动画',
      'settingAnimationHint': '关闭后只留一个静止的红点。',
    };

    const EN = {
      'sidebarLabel': 'Loop habits',
      'title': 'Loop habits',
      'subtitle': '{date} · {done}/{total} done today',
      'add': 'New habit',
      'refresh': 'Refresh',
      'loading': 'Loading…',
      'emptyTitle': 'No habits yet',
      'emptyHint': 'Create a habit and tap a day to check in. Score and streaks use Loop Habit Tracker’s own algorithm.',
      'emptyAction': 'Create the first habit',
      'todayDone': 'Checked in today',
      'todayOpen': 'Not checked in today',
      'streak': '{n}-day streak',
      'streakNone': 'No streak yet',
      'currentStreak': 'Current streak',
      'freqDaily': 'Every day',
      'freqPerWeek': '{n}× per week',
      'freqEveryDays': '{n}× every {d} days',
      'score': 'Score',
      'monthChange': 'Last 30 days',
      'yearChange': 'Last year',
      'total': 'Total check-ins',
      'scoreTitle': 'Score',
      'historyTitle': 'Check-ins per week',
      'calendarTitle': 'Calendar',
      'calendarHint': 'Tap a day to record: done → skip → missed → done. Future days cannot be changed.',
      'bestStreaks': 'Best streaks',
      'noStreaks': 'No streaks yet.',
      'back': 'Back',
      'edit': 'Edit',
      'archive': 'Archive',
      'unarchive': 'Unarchive',
      'delete': 'Delete',
      'deleteConfirm': 'Delete “{name}”? All of its check-ins are removed and cannot be restored.',
      'deleteYes': 'Delete habit',
      'cancel': 'Cancel',
      'save': 'Save',
      'nameLabel': 'Habit name',
      'namePlaceholder': 'For example: read for 20 minutes',
      'questionLabel': 'Question (optional)',
      'questionPlaceholder': 'For example: did you read today?',
      'scheduleLabel': 'Frequency',
      'custom': 'Custom',
      'timesLabel': 'Times',
      'daysLabel': 'Every N days',
      'timesUnit': '×',
      'daysUnit': 'days',
      'colorLabel': 'Colour',
      'createTitle': 'New habit',
      'editTitle': 'Edit habit',
      'stateDone': 'Done',
      'stateMissed': 'Missed',
      'stateSkipped': 'Skipped',
      'stateOpen': 'Not recorded',
      'legendDone': 'Done',
      'legendMissed': 'Missed',
      'legendSkipped': 'Skipped',
      'legendOpen': 'No record',
      'saved': 'Saved',
      'saving': 'Saving…',
      'unsaved': 'Not saved',
      'noActiveHabits': 'No active habits. The archived ones are listed below.',
      'habitMissing': 'That habit does not exist, or was deleted elsewhere.',
      'loadFailed': 'Could not read the habits: {message}',
      'actionFailed': 'That did not work: {message}',
      'retry': 'Retry',
      'weekTitle': 'Last 7 days',
      'weekHint': 'Tap a day to change it',
      'daysCount': '{n} days',
      'archived': 'Archived',
      'ariaHabit': 'Open details for {name}',
      'ariaDay': '{day}: {state}',
      'ariaScore': 'Score {percent}%',
      'close': 'Close',
      'range26': 'Last 26 weeks',
      'weekday': 'Mon,Tue,Wed,Thu,Fri,Sat,Sun',
      'noData': 'No check-ins yet.',
      'pickColor': 'Pick a colour',
      'settings': 'Settings',
      'settingBadge': 'Sidebar reminder',
      'settingBadgeHint': 'Show a red badge on the icon while habits are still open today.',
      'settingAnimation': 'Badge animation',
      'settingAnimationHint': 'Turn off to leave a static red dot.',
    };

    /** Fill `{name}` placeholders without depending on locale-service interpolation. */
    function tr(t, key, vars) {
      const template = t(key);
      if (vars === undefined) return template;
      return template.replace(/\{(\w+)\}/g, (match, name) =>
        vars[name] === undefined ? match : String(vars[name])
      );
    }

    /* ------------------------------------------------------------------ *
     * Date and format helpers
     * ------------------------------------------------------------------ */

    /** `"2026-12-12"` -> a UTC date (day arithmetic never needs a time zone). */
    function dateOfKey(key) {
      if (typeof key !== 'string') return null;
      const parts = key.split('-');
      if (parts.length !== 3) return null;
      const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
      return Number.isNaN(date.getTime()) ? null : date;
    }

    /** 1 = Monday … 7 = Sunday. */
    function isoWeekday(key) {
      const date = dateOfKey(key);
      if (date === null) return 0;
      const weekday = date.getUTCDay();
      return weekday === 0 ? 7 : weekday;
    }

    function shiftKey(key, days) {
      const date = dateOfKey(key);
      if (date === null) return key;
      return new Date(date.getTime() + days * 86400000).toISOString().slice(0, 10);
    }

    function localeOf(getLocale) {
      try {
        const value = getLocale();
        return typeof value === 'string' && value.length > 0 ? value : 'zh';
      } catch {
        return 'zh';
      }
    }

    function isChinese(localeId) {
      return /^zh/i.test(localeId);
    }

    function intlLocale(localeId) {
      return isChinese(localeId) ? 'zh-CN' : 'en-US';
    }

    function monthLabel(key, localeId) {
      const date = dateOfKey(key);
      if (date === null) return key;
      try {
        return new Intl.DateTimeFormat(intlLocale(localeId), { month: 'short' }).format(date);
      } catch {
        return key.slice(5, 7);
      }
    }

    function monthDayLabel(key, localeId) {
      const date = dateOfKey(key);
      if (date === null) return key;
      try {
        return new Intl.DateTimeFormat(intlLocale(localeId), { month: 'short', day: 'numeric' }).format(date);
      } catch {
        return key.slice(5);
      }
    }

    function fullDateLabel(key, localeId) {
      const date = dateOfKey(key);
      if (date === null) return key;
      try {
        return new Intl.DateTimeFormat(intlLocale(localeId), {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        }).format(date);
      } catch {
        return key;
      }
    }

    /** Readable text colour on a saturated palette colour. */
    function textOn(hex) {
      const value = String(hex).replace('#', '');
      const red = parseInt(value.slice(0, 2), 16);
      const green = parseInt(value.slice(2, 4), 16);
      const blue = parseInt(value.slice(4, 6), 16);
      const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
      return luminance > 0.62 ? '#1b1b1b' : '#ffffff';
    }

    function percentOf(score) {
      return `${Math.round(Math.max(0, Math.min(1, score)) * 100)}%`;
    }

    function signedPercent(value) {
      const percent = Math.round(Math.max(-1, Math.min(1, value)) * 100);
      return `${percent >= 0 ? '+' : ''}${percent}%`;
    }

    /** `Frequency(3, 7)` -> "3× per week". */
    function frequencyLabel(frequency, t) {
      const numerator = frequency !== null && typeof frequency === 'object' ? Number(frequency.numerator) : 1;
      const denominator = frequency !== null && typeof frequency === 'object' ? Number(frequency.denominator) : 1;
      if (numerator === 1 && denominator === 1) return t('freqDaily');
      if (denominator === 7) return tr(t, 'freqPerWeek', { n: numerator });
      return tr(t, 'freqEveryDays', { n: numerator, d: denominator });
    }

    /** The state word a cell should carry, shared by rendering and aria labels. */
    function stateWord(value, t) {
      if (value === VALUE.YES) return t('stateDone');
      if (value === VALUE.NO) return t('stateMissed');
      if (value === VALUE.SKIP) return t('stateSkipped');
      return t('stateOpen');
    }

    /** Entry.nextToggleValue with skip enabled, kept in step with engine.js. */
    function nextValue(value) {
      if (value === VALUE.YES) return VALUE.SKIP;
      if (value === VALUE.SKIP) return VALUE.NO;
      return VALUE.YES;
    }

    /* ------------------------------------------------------------------ *
     * Store
     * ------------------------------------------------------------------ */

    function baseUrl(path) {
      if (typeof document === 'undefined' || typeof document.baseURI !== 'string') return `/${path}`;
      try {
        return new URL(path, document.baseURI).pathname;
      } catch {
        return `/${path}`;
      }
    }

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error);
    }

    const store = (() => {
      let snapshot = EMPTY_SNAPSHOT;
      let detail = null;
      let status = 'idle';
      let errorText = '';
      let busy = false;
      let loaded = false;
      let opening = false;
      let state = { rev: 0, snapshot, detail, status, error: errorText, busy, opening };
      const listeners = new Set();
      let loadPromise = null;
      let mutations = 0;
      const queue = [];
      let running = false;

      function publish(patch) {
        state = {
          rev: state.rev + 1,
          snapshot,
          detail,
          status,
          error: errorText,
          busy,
          opening,
          ...patch,
        };
        for (const listener of listeners) {
          try {
            listener();
          } catch {
            // One broken consumer must not stop the others.
          }
        }
      }

      function subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }

      function getState() {
        return state;
      }

      async function requestJson(url, init) {
        const response = await fetch(url, init);
        let body = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }
        if (!response.ok || body === null || body.ok !== true) {
          const message = body !== null && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
          throw new Error(message);
        }
        return body;
      }

      async function load(force) {
        if (loadPromise !== null) return loadPromise;
        if (loaded && force !== true) return undefined;
        const startedAt = mutations;
        status = 'loading';
        publish();
        loadPromise = (async () => {
          try {
            const body = await requestJson(baseUrl(STATE_PATH), {
              method: 'GET',
              headers: { accept: 'application/json' },
              cache: 'no-store',
            });
            // A poll that began before a check-in must never re-install the
            // pre-action snapshot over the newer one.
            if (mutations === startedAt) {
              snapshot = body.snapshot;
              if (detail !== null) {
                const next = await fetchDetail(detail.id);
                if (next.missing === true) detail = null;
                else detail = next.detail;
              }
              loaded = true;
            }
            status = 'ready';
            errorText = '';
          } catch (error) {
            status = 'ready';
            errorText = messageOf(error);
          }
          publish();
        })();
        try {
          await loadPromise;
        } finally {
          loadPromise = null;
        }
        return undefined;
      }

      /** One detail read; `{ missing: true }` means the habit no longer exists. */
      async function fetchDetail(id) {
        const response = await fetch(`${baseUrl(HABIT_PATH)}?id=${encodeURIComponent(id)}`, {
          method: 'GET',
          headers: { accept: 'application/json' },
          cache: 'no-store',
        });
        if (response.status === 404) return { missing: true };
        let body = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }
        if (!response.ok || body === null || body.ok !== true) {
          const message = body !== null && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
          throw new Error(message);
        }
        return { detail: body.detail };
      }

      async function openDetail(id) {
        opening = true;
        publish();
        try {
          const result = await fetchDetail(id);
          if (result.missing === true) {
            errorText = HABIT_MISSING;
          } else {
            detail = result.detail;
            errorText = '';
          }
        } catch (error) {
          errorText = messageOf(error);
        }
        opening = false;
        status = 'ready';
        publish();
      }

      function closeDetail() {
        detail = null;
        opening = false;
        publish();
      }

      /** Actions run in order; rapid taps are queued instead of being dropped. */
      async function act(payload) {
        queue.push(payload);
        if (running) return;
        running = true;
        busy = true;
        publish();
        while (queue.length > 0) {
          const next = queue.shift();
          mutations += 1;
          try {
            const body = await requestJson(baseUrl(ACTION_PATH), {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(next),
            });
            snapshot = body.snapshot;
            if (detail !== null) {
              // Only refresh the detail view that is actually open; creating or
              // deleting a habit must not steal the panel from the list.
              if (next.action === 'delete' || next.action === 'create') detail = null;
              else if (
                body.detail !== undefined &&
                body.detail !== null &&
                body.detail.id === detail.id
              ) {
                detail = body.detail;
              }
            }
            errorText = '';
            loaded = true;
          } catch (error) {
            errorText = messageOf(error);
          }
          publish();
        }
        running = false;
        busy = false;
        publish();
      }

      return { subscribe, getState, load, loadOnce: () => load(true), openDetail, closeDetail, act };
    })();

    function useHabitState() {
      return useSyncExternalStore(store.subscribe, store.getState);
    }

    /* ------------------------------------------------------------------ *
     * Glyphs
     * ------------------------------------------------------------------ */

    function glyph(paths, size, strokeWidth) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block', flex: 'none' },
      }, paths.map((path, index) =>
        h('path', {
          key: index,
          d: path,
          stroke: 'currentColor',
          strokeWidth: strokeWidth === undefined ? 1.7 : strokeWidth,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        })
      ));
    }

    const glyphs = {
      plus: ['M12 5v14', 'M5 12h14'],
      refresh: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 4v4.5h-4.5'],
      back: ['M15 6l-6 6 6 6'],
      pencil: ['M9.9 3.1 12.9 6.1', 'M3.2 9.8 10.4 2.6a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2L6.2 12.8l-3.6.8.6-3.8Z'],
      trash: ['M4 7h16', 'M9 7V4h6v3', 'M6.5 7l1 13h9l1-13'],
      archive: ['M3 5h18v4H3z', 'M5 9v10h14V9', 'M9 13h6'],
      close: ['M6 6l12 12', 'M18 6 6 18'],
      check: ['m4.5 12.5 4.5 4.5 10.5-11'],
      minus: ['M6 12h12'],
      cross: ['m7 7 10 10', 'M17 7 7 17'],
    };

    function Icon(props) {
      return glyph(glyphs[props.name], props.size ?? 16, props.strokeWidth);
    }

    /** OS motion preference. The glyph animates outside every CSS sheet, so it asks directly. */
    function prefersReducedMotion() {
      try {
        return typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      } catch {
        return false;
      }
    }

    /** The sidebar glyph: a Loop-style progress ring with a check inside. */
    function LoopIcon(props) {
      const size = props !== null && typeof props === 'object' && typeof props.size === 'number' ? props.size : 18;
      const state = useHabitState();
      const snapshot = state.snapshot;
      const pending = snapshot.habits.some(
        (habit) =>
          !habit.archived &&
          habit.todayValue !== VALUE.YES &&
          habit.todayValue !== VALUE.AUTO &&
          habit.todayValue !== VALUE.SKIP
      );
      const settings = snapshot.settings ?? DEFAULT_SETTINGS;
      const parts = [
        h('circle', {
          key: 'track',
          cx: 12,
          cy: 12,
          r: 8.6,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          opacity: 0.32,
        }),
        h('path', {
          key: 'ring',
          d: 'M12 3.4a8.6 8.6 0 1 1-8.4 7',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
        }),
        h('path', {
          key: 'tick',
          d: 'm8.2 12.4 2.6 2.6 5-5.3',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      ];
      if (pending && settings.sidebarBadge !== false) {
        // A fixed attention red, not `--dsw-alias-brand-primary`: that token is
        // the design system's neutral ink (near-black on the light theme,
        // near-white on the dark one), so the dot read as a gray dot the same
        // shade as the glyph.
        //
        // The badge stays at full opacity — dimming it made the mark vanish
        // halfway through every breath — and a thin ring pings outward on top
        // of it. SMIL rather than CSS: this glyph renders in the sidebar
        // button, while the bundle's <style> is injected by the panel half, so
        // no class from that sheet is live up here. Geometry stays inside the
        // 24-unit viewBox and clear of the ring.
        const still = settings.badgeAnimation === false || prefersReducedMotion();
        const cx = 16.2;
        const cy = 7.2;
        if (!still) {
          const cycle = { keyTimes: '0;0.55;1', calcMode: 'spline', dur: '2.2s', repeatCount: 'indefinite' };
          parts.push(h('circle', {
            key: 'pendingPing',
            cx,
            cy,
            r: 4.9,
            fill: 'none',
            stroke: '#EF4444',
            strokeWidth: 1.5,
          }, [
            h('animate', {
              key: 'r', attributeName: 'r', values: '4.9;7;7',
              keySplines: '0.25 0.7 0.35 1;0 0 0 1', ...cycle,
            }),
            h('animate', {
              key: 'opacity', attributeName: 'opacity', values: '0.9;0;0',
              keySplines: '0.25 0.7 0.35 1;0 0 0 1', ...cycle,
            }),
          ]));
        }
        parts.push(h('circle', {
          key: 'pending',
          cx,
          cy,
          r: 4.6,
          fill: '#EF4444',
        }, still ? null : h('animate', {
          key: 'r', attributeName: 'r', values: '4.6;4.9;4.6',
          keyTimes: '0;0.5;1', calcMode: 'spline',
          keySplines: '0.4 0 0.2 1;0.4 0 0.2 1', dur: '2.2s', repeatCount: 'indefinite',
        })));
      }
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block', flex: 'none' },
      }, parts);
    }

    /* ------------------------------------------------------------------ *
     * Small visual pieces
     * ------------------------------------------------------------------ */

    function ScoreRing(props) {
      const size = props.size;
      const stroke = props.stroke ?? (size >= 56 ? 7 : 4);
      const radius = (size - stroke) / 2;
      const circumference = 2 * Math.PI * radius;
      const value = Math.max(0, Math.min(1, props.value));
      const dash = value * circumference;
      return h('svg', {
        width: size,
        height: size,
        viewBox: `0 0 ${size} ${size}`,
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block', flex: 'none' },
      }, [
        h('circle', {
          key: 'track',
          cx: size / 2,
          cy: size / 2,
          r: radius,
          fill: 'none',
          stroke: 'var(--dsw-alias-border-l2)',
          strokeWidth: stroke,
          opacity: 0.55,
        }),
        h('circle', {
          key: 'value',
          cx: size / 2,
          cy: size / 2,
          r: radius,
          fill: 'none',
          stroke: props.color,
          strokeWidth: stroke,
          strokeDasharray: `${dash} ${circumference - dash}`,
          strokeLinecap: 'round',
          transform: `rotate(-90 ${size / 2} ${size / 2})`,
        }),
      ]);
    }

    /** One day cell: filled check, muted cross, skipped dash, or an open circle. */
    function DayDot(props) {
      const value = props.value;
      const size = props.size ?? 22;
      const color = props.color;
      const common = {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block' },
      };
      if (value === VALUE.YES) {
        return h('svg', common, [
          h('circle', { key: 'bg', cx: 12, cy: 12, r: 10, fill: color, opacity: 0.16 }),
          h('path', {
            key: 'check',
            d: 'm7.4 12.4 3 3 6.2-6.6',
            stroke: color,
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        ]);
      }
      if (value === VALUE.NO) {
        return h('svg', common, [
          h('path', {
            key: 'cross',
            d: 'm8.4 8.4 7.2 7.2M15.6 8.4l-7.2 7.2',
            stroke: 'var(--dsw-alias-state-warn-primary)',
            strokeWidth: 1.9,
            strokeLinecap: 'round',
            opacity: 0.8,
          }),
        ]);
      }
      if (value === VALUE.SKIP) {
        return h('svg', common, [
          h('circle', {
            key: 'ring',
            cx: 12,
            cy: 12,
            r: 9,
            stroke: 'var(--dsw-alias-state-warn-primary)',
            strokeWidth: 1.4,
            strokeDasharray: '3 3',
            opacity: 0.8,
          }),
          h('path', {
            key: 'dash',
            d: 'M8.5 12h7',
            stroke: 'var(--dsw-alias-state-warn-primary)',
            strokeWidth: 1.7,
            strokeLinecap: 'round',
            opacity: 0.9,
          }),
        ]);
      }
      return h('svg', common, h('circle', {
        cx: 12,
        cy: 12,
        r: 8.6,
        stroke: 'var(--dsw-alias-border-l2)',
        strokeWidth: 1.4,
        opacity: value === VALUE.AUTO ? 0.9 : 0.5,
      }));
    }

    function DayButton(props) {
      const t = props.t;
      const localeId = props.localeId;
      const disabled = props.disabled === true || props.busy === true;
      return h('button', {
        type: 'button',
        className: 'lhx-day',
        disabled,
        'data-today': props.today === true ? 'true' : 'false',
        'aria-label': tr(t, 'ariaDay', {
          day: fullDateLabel(props.day, localeId),
          state: stateWord(props.value, t),
        }),
        title: `${monthDayLabel(props.day, localeId)} · ${stateWord(props.value, t)}`,
        onClick: () => props.onToggle(props.day),
      }, h(DayDot, { value: props.value, color: props.color, size: props.size ?? 26 }));
    }

    /* ------------------------------------------------------------------ *
     * List view
     * ------------------------------------------------------------------ */

    function HabitRow(props) {
      const habit = props.habit;
      const t = props.t;
      const localeId = props.localeId;
      const color = PALETTE[habit.color] ?? PALETTE[8];
      return h('div', { className: 'lhx-row', 'data-archived': habit.archived ? 'true' : 'false' }, [
        h('button', {
          key: 'open',
          type: 'button',
          className: 'lhx-rowMain',
          onClick: () => props.onOpen(habit.id),
          'aria-label': tr(t, 'ariaHabit', { name: habit.name }),
        }, [
          h('span', { key: 'ring', className: 'lhx-ring' },
            h(ScoreRing, { size: 34, value: habit.score, color })
          ),
          h('span', { key: 'text', className: 'lhx-rowText' }, [
            h('span', { key: 'name', className: 'lhx-name' }, habit.name),
            h('span', { key: 'meta', className: 'lhx-meta' }, [
              habit.archived ? `${t('archived')} · ` : '',
              frequencyLabel(habit.frequency, t),
              habit.currentStreak > 0 ? ` · ${tr(t, 'streak', { n: habit.currentStreak })}` : '',
            ]),
          ]),
        ]),
        h('div', {
          key: 'week',
          className: 'lhx-week',
          role: 'group',
          'aria-label': t('weekTitle'),
        }, habit.week.map((cell) =>
          h(DayButton, {
            key: cell.day,
            day: cell.day,
            value: cell.value,
            color,
            t,
            localeId,
            busy: props.busy,
            today: cell.day === props.today,
            onToggle: (day) => props.onToggle(habit.id, day),
          })
        )),
        h('span', { key: 'score', className: 'lhx-rowScore', title: t('score') },
          percentOf(habit.score)
        ),
      ]);
    }

    /** The seven day columns above the strips, aligned with the cells. */
    function WeekHeader(props) {
      const t = props.t;
      const names = t('weekday').split(',');
      return h('div', { className: 'lhx-weekHead', 'aria-hidden': 'true' }, [
        ...props.days.map((day) =>
          h('span', {
            key: day,
            className: 'lhx-weekDay',
            'data-today': day === props.today ? 'true' : 'false',
          }, [
            h('span', { key: 'name', className: 'lhx-weekDayName' }, names[isoWeekday(day) - 1] ?? ''),
            h('span', { key: 'date', className: 'lhx-weekDayNum' }, String(Number(day.slice(8, 10)))),
          ])
        ),
        h('span', { key: 'spacer', className: 'lhx-weekSpacer' }),
      ]);
    }

    function EmptyState(props) {
      const t = props.t;
      return h('div', { className: 'lhx-empty' }, [
        h('div', { key: 'icon', className: 'lhx-emptyIcon' }, h(LoopIcon, { size: 30 })),
        h('p', { key: 'title', className: 'lhx-emptyTitle' }, t('emptyTitle')),
        h('p', { key: 'hint', className: 'lhx-emptyHint' }, t('emptyHint')),
        h('button', {
          key: 'action',
          type: 'button',
          className: 'lhx-primary',
          onClick: props.onAdd,
        }, h(Icon, { name: 'plus', size: 15 }), t('emptyAction')),
      ]);
    }

    /** One labelled switch row in the panel's settings section. */
    function SettingRow(props) {
      return h('div', { className: 'lhx-settingRow' }, [
        h('div', { key: 'text', className: 'lhx-settingText' }, [
          h('span', { key: 'name', className: 'lhx-settingName' }, props.label),
          h('span', { key: 'hint', className: 'lhx-settingHint' }, props.hint),
        ]),
        h('button', {
          key: 'switch',
          type: 'button',
          role: 'switch',
          className: 'lhx-switch',
          'aria-checked': props.checked ? 'true' : 'false',
          'aria-label': props.label,
          disabled: props.disabled === true,
          onClick: () => props.onChange(!props.checked),
        }, h('span', { key: 'knob', className: 'lhx-switchKnob' })),
      ]);
    }

    function ListView(props) {
      const t = props.t;
      const localeId = props.localeId;
      const snapshot = props.snapshot;
      const settings = snapshot.settings ?? DEFAULT_SETTINGS;
      const active = snapshot.habits.filter((habit) => !habit.archived);
      const archived = snapshot.habits.filter((habit) => habit.archived);
      const week = active.length > 0 ? active[0].week : archived.length > 0 ? archived[0].week : [];
      return h('div', { className: 'lhx-list' }, [
        active.length === 0 && archived.length === 0
          ? h(EmptyState, { key: 'empty', t, onAdd: props.onAdd })
          : null,
        active.length > 0 && week.length === 7
          ? h(WeekHeader, { key: 'weekhead', t, today: snapshot.today, days: week.map((cell) => cell.day) })
          : null,
        active.length > 0
          ? h('div', { key: 'active', className: 'lhx-rows' },
              active.map((habit) => h(HabitRow, {
                key: habit.id,
                habit,
                today: snapshot.today,
                t,
                localeId,
                busy: props.busy,
                onOpen: props.onOpen,
                onToggle: props.onToggle,
              }))
            )
          : null,
        active.length === 0 && archived.length > 0
          ? h('p', { key: 'nohabits', className: 'lhx-hint' }, t('noActiveHabits'))
          : null,
        archived.length > 0
          ? h('div', { key: 'archived', className: 'lhx-section' }, [
              h('h3', { key: 'title', className: 'lhx-sectionTitle' }, t('archived')),
              h('div', { key: 'rows', className: 'lhx-rows' },
                archived.map((habit) => h(HabitRow, {
                  key: habit.id,
                  habit,
                  today: snapshot.today,
                  t,
                  localeId,
                  busy: props.busy,
                  onOpen: props.onOpen,
                  onToggle: props.onToggle,
                }))
              ),
            ])
          : null,
        h('div', { key: 'settings', className: 'lhx-section' }, [
          h('h3', { key: 'title', className: 'lhx-sectionTitle' }, t('settings')),
          h('div', { key: 'rows', className: 'lhx-rows' }, [
            h(SettingRow, {
              key: 'badge',
              label: t('settingBadge'),
              hint: t('settingBadgeHint'),
              checked: settings.sidebarBadge !== false,
              onChange: (value) => props.onSetting('sidebarBadge', value),
            }),
            h(SettingRow, {
              key: 'animation',
              label: t('settingAnimation'),
              hint: t('settingAnimationHint'),
              checked: settings.badgeAnimation !== false,
              disabled: settings.sidebarBadge === false,
              onChange: (value) => props.onSetting('badgeAnimation', value),
            }),
          ]),
        ]),
      ]);
    }

    /* ------------------------------------------------------------------ *
     * Detail view
     * ------------------------------------------------------------------ */

    function ScoreChart(props) {
      const scores = props.scores;
      const t = props.t;
      const localeId = props.localeId;
      const color = props.color;
      const width = 640;
      const height = 150;
      const padding = { top: 10, right: 8, bottom: 20, left: 34 };
      const innerWidth = width - padding.left - padding.right;
      const innerHeight = height - padding.top - padding.bottom;
      const points = scores.map((point, index) => {
        const x = padding.left + (scores.length <= 1 ? 0 : (index / (scores.length - 1)) * innerWidth);
        const y = padding.top + (1 - Math.max(0, Math.min(1, point.score))) * innerHeight;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      const grid = [0, 0.5, 1].map((ratio) => {
        const y = padding.top + (1 - ratio) * innerHeight;
        return h('g', { key: ratio }, [
          h('line', {
            key: 'line',
            x1: padding.left,
            x2: width - padding.right,
            y1: y,
            y2: y,
            stroke: 'var(--dsw-alias-border-l1)',
            strokeWidth: 1,
          }),
          h('text', {
            key: 'label',
            x: padding.left - 6,
            y: y + 3,
            textAnchor: 'end',
            fontSize: 9,
            fill: 'var(--dsw-alias-label-secondary)',
          }, `${Math.round(ratio * 100)}%`),
        ]);
      });
      const ticks = scores.length === 0
        ? []
        : [0, Math.floor(scores.length / 2), scores.length - 1].map((index) =>
            h('text', {
              key: `tick-${index}`,
              x: padding.left + (scores.length <= 1 ? 0 : (index / (scores.length - 1)) * innerWidth),
              y: height - 4,
              textAnchor: index === 0 ? 'start' : index === scores.length - 1 ? 'end' : 'middle',
              fontSize: 9,
              fill: 'var(--dsw-alias-label-secondary)',
            }, monthDayLabel(scores[index].day, localeId))
          );
      return h('div', { className: 'lhx-card' }, [
        h('div', { key: 'head', className: 'lhx-cardHead' }, t('scoreTitle')),
        h('svg', {
          key: 'chart',
          className: 'lhx-chart',
          viewBox: `0 0 ${width} ${height}`,
          role: 'img',
          'aria-label': `${t('scoreTitle')} ${percentOf(props.score)}`,
        }, [
          ...grid,
          h('polyline', {
            key: 'line',
            points: points.join(' '),
            fill: 'none',
            stroke: color,
            strokeWidth: 2,
            strokeLinejoin: 'round',
            strokeLinecap: 'round',
            vectorEffect: 'non-scaling-stroke',
          }),
          ...ticks,
        ]),
      ]);
    }

    function HistoryChart(props) {
      const weeks = props.weeks;
      const t = props.t;
      const localeId = props.localeId;
      const color = props.color;
      const width = 640;
      const height = 150;
      const padding = { top: 22, right: 8, bottom: 24, left: 8 };
      const innerWidth = width - padding.left - padding.right;
      const innerHeight = height - padding.top - padding.bottom;
      const max = Math.max(1, ...weeks.map((week) => week.count));
      const slot = weeks.length === 0 ? innerWidth : innerWidth / weeks.length;
      const barWidth = Math.max(6, Math.min(22, slot * 0.55));
      return h('div', { className: 'lhx-card' }, [
        h('div', { key: 'head', className: 'lhx-cardHead' }, t('historyTitle')),
        h('svg', {
          key: 'chart',
          className: 'lhx-chart',
          viewBox: `0 0 ${width} ${height}`,
          role: 'img',
          'aria-label': t('historyTitle'),
        }, [
          h('line', {
            key: 'base',
            x1: padding.left,
            x2: width - padding.right,
            y1: padding.top + innerHeight,
            y2: padding.top + innerHeight,
            stroke: 'var(--dsw-alias-border-l1)',
            strokeWidth: 1,
          }),
          ...weeks.map((week, index) => {
            const barHeight = week.count === 0 ? 0 : Math.max(2, (week.count / max) * innerHeight);
            const x = padding.left + index * slot + slot / 2 - barWidth / 2;
            const y = padding.top + innerHeight - barHeight;
            return h('g', { key: week.day }, [
              barHeight > 0
                ? h('rect', {
                    key: 'bar',
                    x,
                    y,
                    width: barWidth,
                    height: barHeight,
                    rx: 2,
                    fill: color,
                    opacity: 0.9,
                  })
                : null,
              week.count > 0
                ? h('text', {
                    key: 'count',
                    x: x + barWidth / 2,
                    y: y - 4,
                    textAnchor: 'middle',
                    fontSize: 9,
                    fill: 'var(--dsw-alias-label-secondary)',
                  }, String(week.count))
                : null,
              h('text', {
                key: 'label',
                x: x + barWidth / 2,
                y: height - 8,
                textAnchor: 'middle',
                fontSize: 9,
                fill: 'var(--dsw-alias-label-secondary)',
              }, monthDayLabel(week.day, localeId)),
            ]);
          }),
        ]),
      ]);
    }

    function CalendarHeatmap(props) {
      const cells = props.cells;
      const t = props.t;
      const localeId = props.localeId;
      const color = props.color;
      const today = props.today;
      const onColor = textOn(color);
      const weekdayNames = t('weekday').split(',');

      const layout = useMemo(() => {
        const weeks = [];
        let column = [];
        const first = cells.length > 0 ? cells[0].day : today;
        const leading = Math.max(0, isoWeekday(first) - 1);
        for (let index = 0; index < leading; index += 1) column.push(null);
        for (const cell of cells) {
          column.push(cell);
          if (column.length === 7) {
            weeks.push(column);
            column = [];
          }
        }
        if (column.length > 0) {
          while (column.length < 7) column.push(null);
          weeks.push(column);
        }
        const labels = [];
        let lastMonth = '';
        weeks.forEach((week, index) => {
          const firstOfMonth = week.find((cell) => cell !== null && cell.day.endsWith('-01'));
          if (firstOfMonth !== undefined) {
            const month = firstOfMonth.day.slice(0, 7);
            if (month !== lastMonth) {
              lastMonth = month;
              labels.push({ column: index, text: monthLabel(firstOfMonth.day, localeId) });
            }
          }
        });
        return { weeks, labels };
      }, [cells, today, localeId]);

      const template = { gridTemplateColumns: `repeat(${layout.weeks.length}, 20px)` };

      return h('div', { className: 'lhx-card' }, [
        h('div', { key: 'head', className: 'lhx-cardHead' }, [
          h('span', { key: 'title' }, t('calendarTitle')),
          h('span', { key: 'range', className: 'lhx-cardHint' }, t('range26')),
        ]),
        h('div', { key: 'scroll', className: 'lhx-heatScroll' },
          h('div', { className: 'lhx-heatInner' }, [
            h('div', { key: 'main', className: 'lhx-heatMain' }, [
              h('div', {
                key: 'months',
                className: 'lhx-heatMonths',
                style: template,
              }, layout.labels.map((label) =>
                h('span', { key: label.text + label.column, style: { gridColumn: label.column + 1 } }, label.text)
              )),
              h('div', {
                key: 'grid',
                className: 'lhx-heatGrid',
                style: template,
              }, layout.weeks.flatMap((week, column) =>
                week.map((cell, row) => cell === null
                  ? h('span', { key: `blank-${column}-${row}`, className: 'lhx-heatBlank' })
                  : h('button', {
                      key: cell.day,
                      type: 'button',
                      className: 'lhx-heatCell',
                      'data-state': cell.value,
                      'data-today': cell.day === today ? 'true' : 'false',
                      style: cell.value === VALUE.YES
                        ? { background: color, borderColor: color, color: onColor }
                        : undefined,
                      disabled: cell.day > today || props.busy,
                      title: `${fullDateLabel(cell.day, localeId)} · ${stateWord(cell.value, t)}`,
                      'aria-label': tr(t, 'ariaDay', {
                        day: fullDateLabel(cell.day, localeId),
                        state: stateWord(cell.value, t),
                      }),
                      onClick: () => props.onToggle(cell.day),
                    }, String(Number(cell.day.slice(8, 10))))
                )
              )),
            ]),
            h('div', { key: 'weekdays', className: 'lhx-heatWeekdays' },
              weekdayNames.map((name) =>
                h('span', { key: name, className: 'lhx-heatWeekday' }, name)
              )),
          ])
        ),
        h('div', { key: 'foot', className: 'lhx-heatFoot' }, [
          h('p', { key: 'hint', className: 'lhx-hint' }, t('calendarHint')),
          h('div', { key: 'legend', className: 'lhx-legend' }, [
            h('span', { key: 'done', className: 'lhx-legendItem' }, [
              h('i', { key: 'sw', className: 'lhx-swatch', style: { background: color } }),
              t('legendDone'),
            ]),
            h('span', { key: 'missed', className: 'lhx-legendItem' }, [
              h('i', { key: 'sw', className: 'lhx-swatch', 'data-kind': 'missed' }),
              t('legendMissed'),
            ]),
            h('span', { key: 'skipped', className: 'lhx-legendItem' }, [
              h('i', { key: 'sw', className: 'lhx-swatch', 'data-kind': 'skipped' }),
              t('legendSkipped'),
            ]),
            h('span', { key: 'open', className: 'lhx-legendItem' }, [
              h('i', { key: 'sw', className: 'lhx-swatch', 'data-kind': 'open' }),
              t('legendOpen'),
            ]),
          ]),
        ]),
      ]);
    }

    function DetailView(props) {
      const detail = props.detail;
      const t = props.t;
      const localeId = props.localeId;
      const color = PALETTE[detail.color] ?? PALETTE[8];
      const [confirming, setConfirming] = useState(false);
      const cancelRef = useRef(null);

      useEffect(() => {
        setConfirming(false);
      }, [detail.id]);

      useEffect(() => {
        if (confirming && cancelRef.current !== null) cancelRef.current.focus();
      }, [confirming]);

      useEffect(() => {
        if (!confirming) return undefined;
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setConfirming(false);
          }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
      }, [confirming]);

      return h('div', { className: 'lhx-detail' }, [
        h('div', { key: 'head', className: 'lhx-detailHead' }, [
          h('button', {
            key: 'back',
            type: 'button',
            className: 'lhx-iconBtn',
            'aria-label': t('back'),
            title: t('back'),
            onClick: props.onBack,
          }, h(Icon, { name: 'back', size: 18 })),
          h('div', { key: 'title', className: 'lhx-detailTitle' }, [
            h('h2', { key: 'name', className: 'lhx-detailName' }, detail.name),
            h('p', { key: 'sub', className: 'lhx-detailSub' }, [
              detail.question.length > 0 ? `${detail.question} · ` : '',
              frequencyLabel(detail.frequency, t),
            ]),
          ]),
          confirming
            ? null
            : h('div', { key: 'actions', className: 'lhx-detailActions' }, [
                h('button', {
                  key: 'edit',
                  type: 'button',
                  className: 'lhx-ghost',
                  disabled: props.busy,
                  onClick: () => props.onEdit(detail),
                }, h(Icon, { name: 'pencil', size: 14 }), t('edit')),
                h('button', {
                  key: 'archive',
                  type: 'button',
                  className: 'lhx-ghost',
                  disabled: props.busy,
                  onClick: () => props.onArchive(detail),
                }, h(Icon, { name: 'archive', size: 14 }), detail.archived ? t('unarchive') : t('archive')),
                h('button', {
                  key: 'delete',
                  type: 'button',
                  className: 'lhx-ghost lhx-danger',
                  disabled: props.busy,
                  onClick: () => setConfirming(true),
                }, h(Icon, { name: 'trash', size: 14 }), t('delete')),
              ]),
        ]),
        confirming
          ? h('div', {
              key: 'confirm',
              className: 'lhx-confirm',
              role: 'alertdialog',
              'aria-label': tr(t, 'deleteConfirm', { name: detail.name }),
            }, [
              h('p', { key: 'text' }, tr(t, 'deleteConfirm', { name: detail.name })),
              h('div', { key: 'actions', className: 'lhx-confirmActions' }, [
                h('button', {
                  key: 'yes',
                  type: 'button',
                  className: 'lhx-dangerBtn',
                  disabled: props.busy,
                  onClick: () => props.onDelete(detail),
                }, t('deleteYes')),
                h('button', {
                  key: 'no',
                  ref: cancelRef,
                  type: 'button',
                  className: 'lhx-ghost',
                  onClick: () => setConfirming(false),
                }, t('cancel')),
              ]),
            ])
          : null,
        h('div', { key: 'overview', className: 'lhx-card lhx-overview' }, [
          h('div', { key: 'ring', className: 'lhx-overviewRing' }, [
            h(ScoreRing, { key: 'svg', size: 84, value: detail.score, color }),
            h('span', { key: 'percent', className: 'lhx-overviewPercent' }, percentOf(detail.score)),
            h('span', { key: 'label', className: 'lhx-overviewLabel' }, t('score')),
          ]),
          h('div', { key: 'stats', className: 'lhx-overviewStats' }, [
            h('div', { key: 'month', className: 'lhx-stat' }, [
              h('span', { key: 'v', className: 'lhx-statValue' }, signedPercent(detail.scorePreviousMonth)),
              h('span', { key: 'l', className: 'lhx-statLabel' }, t('monthChange')),
            ]),
            h('div', { key: 'year', className: 'lhx-stat' }, [
              h('span', { key: 'v', className: 'lhx-statValue' }, signedPercent(detail.scorePreviousYear)),
              h('span', { key: 'l', className: 'lhx-statLabel' }, t('yearChange')),
            ]),
            h('div', { key: 'total', className: 'lhx-stat' }, [
              h('span', { key: 'v', className: 'lhx-statValue' }, String(detail.totalCheckmarks)),
              h('span', { key: 'l', className: 'lhx-statLabel' }, t('total')),
            ]),
            h('div', { key: 'streak', className: 'lhx-stat' }, [
              h('span', { key: 'v', className: 'lhx-statValue' }, tr(t, 'daysCount', { n: detail.currentStreak })),
              h('span', { key: 'l', className: 'lhx-statLabel' }, t('currentStreak')),
            ]),
          ]),
        ]),
        h(ScoreChart, {
          key: 'score',
          scores: detail.scores,
          score: detail.score,
          color,
          t,
          localeId,
        }),
        h(HistoryChart, {
          key: 'history',
          weeks: detail.weeks,
          color,
          t,
          localeId,
        }),
        h(CalendarHeatmap, {
          key: 'calendar',
          cells: detail.cells,
          today: props.today,
          color,
          t,
          localeId,
          busy: props.busy,
          onToggle: (day) => props.onToggle(detail.id, day),
        }),
        h('div', { key: 'streaks', className: 'lhx-card' }, [
          h('div', { key: 'head', className: 'lhx-cardHead' }, t('bestStreaks')),
          detail.bestStreaks.length === 0
            ? h('p', { key: 'empty', className: 'lhx-hint lhx-cardBody' }, t('noStreaks'))
            : h('ul', { key: 'list', className: 'lhx-streaks' }, detail.bestStreaks.map((streak) =>
                h('li', { key: `${streak.start}-${streak.end}`, className: 'lhx-streakRow' }, [
                  h('span', { key: 'length', className: 'lhx-streakLength' }, tr(t, 'daysCount', { n: streak.length })),
                  h('span', { key: 'range', className: 'lhx-streakRange' },
                    `${monthDayLabel(streak.start, localeId)} → ${monthDayLabel(streak.end, localeId)}`),
                ])
              )),
        ]),
      ]);
    }

    /* ------------------------------------------------------------------ *
     * Habit dialog
     * ------------------------------------------------------------------ */

    const SCHEDULES = [
      { id: 'daily', numerator: 1, denominator: 1 },
      { id: 'w3', numerator: 3, denominator: 7 },
      { id: 'w2', numerator: 2, denominator: 7 },
      { id: 'w1', numerator: 1, denominator: 7 },
      { id: 'custom', numerator: 0, denominator: 0 },
    ];

    function scheduleOf(frequency) {
      const numerator = Number(frequency?.numerator ?? 1);
      const denominator = Number(frequency?.denominator ?? 1);
      const known = SCHEDULES.find(
        (item) => item.id !== 'custom' && item.numerator === numerator && item.denominator === denominator
      );
      return known === undefined ? 'custom' : known.id;
    }

    function HabitDialog(props) {
      const t = props.t;
      const localeId = props.localeId;
      const editing = props.habit !== null && props.habit !== undefined;
      const [name, setName] = useState(editing ? props.habit.name : '');
      const [question, setQuestion] = useState(editing ? props.habit.question : '');
      const [schedule, setSchedule] = useState(
        editing ? scheduleOf(props.habit.frequency) : 'daily'
      );
      const [times, setTimes] = useState(
        editing ? String(props.habit.frequency.numerator) : '3'
      );
      const [days, setDays] = useState(
        editing ? String(props.habit.frequency.denominator) : '7'
      );
      const [color, setColor] = useState(editing ? props.habit.color : 8);
      const [problem, setProblem] = useState('');
      const inputRef = useRef(null);
      const dialogRef = useRef(null);

      useEffect(() => {
        const previous = document.activeElement;
        if (inputRef.current !== null) inputRef.current.focus();
        return () => {
          if (previous !== null && typeof previous.focus === 'function') previous.focus();
        };
      }, []);

      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            props.onClose();
            return;
          }
          if (event.key !== 'Tab' || dialogRef.current === null) return;
          // Keep Tab inside the dialog while it is open.
          const focusable = dialogRef.current.querySelectorAll(
            'input, button, [tabindex]:not([tabindex="-1"])'
          );
          if (focusable.length === 0) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
      }, [props.onClose]);

      function frequency() {
        const preset = SCHEDULES.find((item) => item.id === schedule);
        if (preset !== undefined && preset.id !== 'custom') {
          return { numerator: preset.numerator, denominator: preset.denominator };
        }
        const numerator = Math.max(1, Math.min(31, Number(times) || 1));
        const denominator = Math.max(numerator, Math.min(31, Number(days) || 7));
        return { numerator, denominator };
      }

      function submit(event) {
        event.preventDefault();
        const trimmed = name.trim().slice(0, MAX_NAME);
        if (trimmed.length === 0) {
          setProblem(t('nameLabel'));
          return;
        }
        props.onSubmit({
          name: trimmed,
          question: question.trim().slice(0, MAX_QUESTION),
          frequency: frequency(),
          color,
        });
      }

      return h('div', {
        className: 'lhx-overlay',
        role: 'presentation',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget) props.onClose();
        },
      }, h('form', {
        ref: dialogRef,
        className: 'lhx-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': editing ? t('editTitle') : t('createTitle'),
        onSubmit: submit,
      }, [
        h('div', { key: 'head', className: 'lhx-dialogHead' }, [
          h('h2', { key: 'title', className: 'lhx-dialogTitle' }, editing ? t('editTitle') : t('createTitle')),
          h('button', {
            key: 'close',
            type: 'button',
            className: 'lhx-iconBtn',
            'aria-label': t('close'),
            title: t('close'),
            onClick: props.onClose,
          }, h(Icon, { name: 'close', size: 16 })),
        ]),
        h('label', { key: 'name', className: 'lhx-field' }, [
          h('span', { key: 'label', className: 'lhx-fieldLabel' }, t('nameLabel')),
          h('input', {
            key: 'input',
            ref: inputRef,
            className: 'lhx-input',
            value: name,
            maxLength: MAX_NAME,
            placeholder: t('namePlaceholder'),
            'aria-invalid': problem.length > 0 ? 'true' : 'false',
            'aria-describedby': problem.length > 0 ? 'lhx-name-problem' : undefined,
            onChange: (event) => {
              setName(event.target.value);
              setProblem('');
            },
          }),
        ]),
        h('label', { key: 'question', className: 'lhx-field' }, [
          h('span', { key: 'label', className: 'lhx-fieldLabel' }, t('questionLabel')),
          h('input', {
            key: 'input',
            className: 'lhx-input',
            value: question,
            maxLength: MAX_QUESTION,
            placeholder: t('questionPlaceholder'),
            onChange: (event) => setQuestion(event.target.value),
          }),
        ]),
        h('div', { key: 'schedule', className: 'lhx-field' }, [
          h('span', { key: 'label', className: 'lhx-fieldLabel' }, t('scheduleLabel')),
          h('div', { key: 'options', className: 'lhx-schedule', role: 'group', 'aria-label': t('scheduleLabel') },
            SCHEDULES.map((item) => h('button', {
              key: item.id,
              type: 'button',
              className: 'lhx-chip',
              'aria-pressed': schedule === item.id ? 'true' : 'false',
              onClick: () => setSchedule(item.id),
            }, item.id === 'custom'
              ? t('custom')
              : item.id === 'daily'
                ? t('freqDaily')
                : tr(t, 'freqPerWeek', { n: item.numerator })))
          ),
          schedule === 'custom'
            ? h('div', { key: 'custom', className: 'lhx-custom' }, [
                h('label', { key: 'times', className: 'lhx-inlineField' }, [
                  h('span', { key: 'l' }, t('timesLabel')),
                  h('input', {
                    key: 'input',
                    className: 'lhx-input lhx-number',
                    type: 'number',
                    min: 1,
                    max: 31,
                    value: times,
                    onChange: (event) => setTimes(event.target.value),
                  }),
                  h('span', { key: 'u' }, t('timesUnit')),
                ]),
                h('label', { key: 'days', className: 'lhx-inlineField' }, [
                  h('span', { key: 'l' }, t('daysLabel')),
                  h('input', {
                    key: 'input',
                    className: 'lhx-input lhx-number',
                    type: 'number',
                    min: 1,
                    max: 31,
                    value: days,
                    onChange: (event) => setDays(event.target.value),
                  }),
                  h('span', { key: 'u' }, t('daysUnit')),
                ]),
              ])
            : null,
        ]),
        h('div', { key: 'color', className: 'lhx-field' }, [
          h('span', { key: 'label', className: 'lhx-fieldLabel' }, t('colorLabel')),
          h('div', { key: 'swatches', className: 'lhx-swatches', role: 'group', 'aria-label': t('pickColor') },
            COLOR_CHOICES.map((index) => h('button', {
              key: index,
              type: 'button',
              className: 'lhx-swatchBtn',
              style: { background: PALETTE[index] },
              'aria-pressed': color === index ? 'true' : 'false',
              'aria-label': `${t('colorLabel')}: ${(isChinese(localeId) ? COLOR_NAMES.zh : COLOR_NAMES.en)[index]}`,
              onClick: () => setColor(index),
            }))
          ),
        ]),
        problem.length > 0
          ? h('p', { key: 'problem', id: 'lhx-name-problem', className: 'lhx-problem' }, problem)
          : null,
        h('div', { key: 'actions', className: 'lhx-dialogActions' }, [
          h('button', {
            key: 'cancel',
            type: 'button',
            className: 'lhx-ghost',
            onClick: props.onClose,
          }, t('cancel')),
          h('button', {
            key: 'save',
            type: 'submit',
            className: 'lhx-primary',
            disabled: props.busy,
          }, editing ? t('save') : t('add')),
        ]),
      ]));
    }

    /* ------------------------------------------------------------------ *
     * Panel
     * ------------------------------------------------------------------ */

    function LoopHabitsPanel(props) {
      const t = props.t === undefined ? props.translate : props.t;
      const getLocale = props.getLocale;
      const localeId = localeOf(getLocale);
      const state = useHabitState();
      const snapshot = state.snapshot;
      const [dialog, setDialog] = useState(null);

      useEffect(() => {
        void store.load();
        const onVisible = () => {
          if (document.visibilityState === 'visible') void store.loadOnce();
        };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        const timer = setInterval(() => {
          if (document.visibilityState === 'visible') void store.loadOnce();
        }, REFRESH_MS);
        return () => {
          document.removeEventListener('visibilitychange', onVisible);
          window.removeEventListener('focus', onVisible);
          clearInterval(timer);
        };
      }, []);

      const busy = state.busy;
      const today = snapshot.today;

      function toggle(habitId, day) {
        void store.act({ action: 'toggle', id: habitId, day });
      }

      return h('div', { className: 'lhx-root' }, [
        h('div', { key: 'scroll', className: 'lhx-scroll' }, [
          h('div', { key: 'inner', className: 'lhx-inner' }, [
          h('header', { key: 'header', className: 'lhx-header' }, [
            h('div', { key: 'titles', className: 'lhx-titles' }, [
              h('h1', { key: 'title', className: 'lhx-title' }, t('title')),
              h('p', { key: 'sub', className: 'lhx-subtitle' },
                tr(t, 'subtitle', {
                  date: snapshot.today.length > 0 ? fullDateLabel(snapshot.today, localeId) : '',
                  done: snapshot.doneToday,
                  total: snapshot.activeCount,
                })),
            ]),
            h('div', { key: 'actions', className: 'lhx-headerActions' }, [
              h('button', {
                key: 'refresh',
                type: 'button',
                className: 'lhx-iconBtn',
                disabled: busy,
                'aria-label': t('refresh'),
                title: t('refresh'),
                onClick: () => void store.loadOnce(),
              }, h(Icon, { name: 'refresh', size: 16 })),
              h('button', {
                key: 'add',
                type: 'button',
                className: 'lhx-primary',
                disabled: busy,
                onClick: () => setDialog({ habit: null }),
              }, h(Icon, { name: 'plus', size: 15 }), t('add')),
            ]),
          ]),
          state.error.length > 0
            ? h('div', { key: 'error', className: 'lhx-banner', role: 'alert' }, [
                h('span', { key: 'text' },
                  state.error === HABIT_MISSING
                    ? t('habitMissing')
                    : state.status === 'ready' && snapshot.today.length > 0
                      ? tr(t, 'actionFailed', { message: state.error })
                      : tr(t, 'loadFailed', { message: state.error })),
                h('button', {
                  key: 'retry',
                  type: 'button',
                  className: 'lhx-link',
                  onClick: () => void store.loadOnce(),
                }, t('retry')),
              ])
            : null,
          state.opening === true
            ? h('p', { key: 'opening', className: 'lhx-hint lhx-loading' }, t('loading'))
            : state.status === 'loading' && snapshot.today.length === 0
              ? h('p', { key: 'loading', className: 'lhx-hint lhx-loading' }, t('loading'))
              : state.detail !== null
                ? h(DetailView, {
                    key: 'detail',
                    detail: state.detail,
                    today,
                    busy,
                    t,
                    localeId,
                    onBack: () => store.closeDetail(),
                    onEdit: (habit) => setDialog({ habit }),
                    onArchive: (habit) => void store.act({
                      action: 'update',
                      id: habit.id,
                      archived: !habit.archived,
                    }),
                    onDelete: (habit) => {
                      store.closeDetail();
                      void store.act({ action: 'delete', id: habit.id });
                    },
                    onToggle: toggle,
                  })
                : h(ListView, {
                    key: 'list',
                    snapshot,
                    busy,
                    t,
                    localeId,
                    onAdd: () => setDialog({ habit: null }),
                    onOpen: (id) => void store.openDetail(id),
                    onToggle: toggle,
                    onSetting: (key, value) => void store.act({ action: 'settings', [key]: value }),
                  }),
          ]),
        ]),
        h('footer', { key: 'footer', className: 'lhx-footer' }, [
          h('span', {
            key: 'state',
            className: 'lhx-footState',
            'data-error': state.error.length > 0 ? 'true' : 'false',
            role: 'status',
            'aria-live': 'polite',
          }, busy ? t('saving') : state.error.length > 0 ? t('unsaved') : t('saved')),
          h('span', { key: 'weekhint', className: 'lhx-footHint' }, t('weekHint')),
        ]),
        dialog !== null
          ? h(HabitDialog, {
              key: 'dialog',
              habit: dialog.habit,
              busy,
              t,
              localeId,
              onClose: () => setDialog(null),
              onSubmit: (values) => {
                const editing = dialog.habit !== null;
                setDialog(null);
                if (editing) {
                  void store.act({
                    action: 'update',
                    id: dialog.habit.id,
                    name: values.name,
                    question: values.question,
                    frequency: values.frequency,
                    color: values.color,
                  });
                } else {
                  void store.act({
                    action: 'create',
                    name: values.name,
                    question: values.question,
                    frequency: values.frequency,
                    color: values.color,
                  });
                }
              },
            })
          : null,
      ]);
    }

    /* ------------------------------------------------------------------ *
     * Styles
     * ------------------------------------------------------------------ */

    const CSS = `
.lhx-root{display:flex;flex-direction:column;height:100%;min-height:0;padding:22px 24px 18px;box-sizing:border-box;overflow:hidden;font-size:13px;color:var(--dsw-alias-label-primary)}
.lhx-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;width:100%;max-width:760px;margin:0 auto;display:flex;flex-direction:column;padding:0 2px;box-sizing:border-box}
.lhx-inner{display:flex;flex-direction:column;gap:14px;width:100%;flex:1 1 auto;min-height:0}
.lhx-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex:none}
.lhx-titles{display:flex;flex-direction:column;gap:3px;min-width:0}
.lhx-title{margin:0;font-size:20px;line-height:28px;font-weight:600}
.lhx-subtitle{margin:0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.lhx-headerActions{display:flex;align-items:center;gap:8px;flex:none}
.lhx-list{display:flex;flex-direction:column;gap:14px;min-height:0}
.lhx-section{display:flex;flex-direction:column;gap:6px}
.lhx-sectionTitle{margin:0;font-size:11.5px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-secondary)}
.lhx-rows{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.lhx-settingRow{display:flex;align-items:center;gap:12px;padding:10px 12px;border-top:1px solid var(--dsw-alias-border-l1);min-width:0}
.lhx-settingRow:first-child{border-top:0}
.lhx-settingText{display:flex;flex-direction:column;gap:2px;flex:1 1 auto;min-width:0}
.lhx-settingName{font-size:13px;font-weight:500}
.lhx-settingHint{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary)}
.lhx-switch{position:relative;flex:none;width:36px;height:20px;padding:0;border:0;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);cursor:pointer;transition:background-color .15s ease}
.lhx-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary)}
.lhx-switch:disabled{opacity:.45;cursor:default}
.lhx-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.lhx-switchKnob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-base);transition:transform .15s ease}
.lhx-switch[aria-checked="true"] .lhx-switchKnob{transform:translateX(16px)}
.lhx-row{display:flex;align-items:center;gap:10px;padding:9px 12px;border-top:1px solid var(--dsw-alias-border-l1);min-width:0}
.lhx-row:first-child{border-top:0}
.lhx-row[data-archived="true"]{opacity:.62}
.lhx-rowMain{display:flex;align-items:center;gap:10px;flex:1 1 auto;min-width:0;padding:0;border:0;background:0 0;color:inherit;font:inherit;text-align:left;cursor:pointer;border-radius:6px}
.lhx-rowMain:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.lhx-ring{display:flex;flex:none}
.lhx-rowText{display:flex;flex-direction:column;gap:2px;min-width:0}
.lhx-name{font-size:13.5px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lhx-meta{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lhx-week{display:flex;align-items:center;gap:2px;flex:none}
.lhx-weekHead{display:flex;justify-content:flex-end;align-items:center;gap:2px;padding:0 12px;margin-bottom:-6px}
.lhx-weekDay{display:flex;flex-direction:column;align-items:center;gap:1px;width:30px;font-size:9px;line-height:11px;color:var(--dsw-alias-label-secondary)}
.lhx-weekDayNum{font-size:9.5px;line-height:11px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.lhx-weekDay[data-today="true"],.lhx-weekDay[data-today="true"] .lhx-weekDayNum{color:var(--dsw-alias-brand-primary);font-weight:600}
.lhx-weekSpacer{width:40px;margin-left:8px;flex:none}
.lhx-day{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:7px;background:0 0;cursor:pointer;color:inherit}
.lhx-day:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent)}
.lhx-day:disabled{cursor:default;opacity:.55}
.lhx-day:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px}
.lhx-day[data-today="true"]{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent)}
.lhx-rowScore{flex:none;width:40px;text-align:right;font-size:11.5px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.lhx-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:44px 20px;border:1px dashed var(--dsw-alias-border-l2);border-radius:10px;text-align:center}
.lhx-emptyIcon{color:var(--dsw-alias-label-secondary)}
.lhx-emptyTitle{margin:0;font-size:14px;font-weight:600}
.lhx-emptyHint{margin:0;max-width:420px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.lhx-primary{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:7px;border:1px solid transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer}
.lhx-primary:disabled,.lhx-ghost:disabled,.lhx-dangerBtn:disabled,.lhx-iconBtn:disabled{opacity:.55;cursor:default}
.lhx-primary:hover{filter:brightness(1.05)}
.lhx-primary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.lhx-ghost{display:inline-flex;align-items:center;gap:5px;padding:5px 9px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.lhx-ghost:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent)}
.lhx-danger{color:var(--dsw-alias-state-error-primary)}
.lhx-dangerBtn{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:7px;border:1px solid transparent;background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-base);font:inherit;font-size:12px;font-weight:500;cursor:pointer}
.lhx-iconBtn{display:grid;place-items:center;width:28px;height:28px;padding:0;border:1px solid transparent;border-radius:7px;background:0 0;color:var(--dsw-alias-label-secondary);cursor:pointer}
.lhx-iconBtn:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);color:var(--dsw-alias-label-primary)}
.lhx-iconBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.lhx-detail{display:flex;flex-direction:column;gap:12px;min-height:0}
.lhx-detailHead{display:flex;align-items:flex-start;gap:10px}
.lhx-detailTitle{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}
.lhx-detailName{margin:0;font-size:16px;line-height:22px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lhx-detailSub{margin:0;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lhx-detailActions{display:flex;align-items:center;gap:6px;flex:none}
.lhx-card{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.lhx-cardHead{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12.5px;font-weight:600}
.lhx-cardHint{font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary)}
.lhx-cardBody{padding:0}
.lhx-hint{margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.lhx-overview{flex-direction:row;align-items:center;gap:20px}
.lhx-overviewRing{position:relative;flex:none;width:84px;height:84px;display:grid;place-items:center}
.lhx-overviewPercent{position:absolute;top:28px;font-size:16px;font-weight:600;font-variant-numeric:tabular-nums}
.lhx-overviewLabel{position:absolute;top:49px;font-size:10px;color:var(--dsw-alias-label-secondary)}
.lhx-overviewStats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;flex:1 1 auto}
.lhx-stat{display:flex;flex-direction:column;gap:2px;min-width:0}
.lhx-statValue{font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}
.lhx-statLabel{font-size:10.5px;line-height:14px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lhx-chart{display:block;width:100%;height:auto}
.lhx-heatScroll{overflow-x:auto;padding-bottom:2px}
.lhx-heatInner{display:flex;align-items:flex-start;gap:8px;min-width:max-content}
.lhx-heatMain{display:flex;flex-direction:column;gap:4px}
.lhx-heatWeekdays{display:grid;grid-template-rows:repeat(7,20px);gap:3px;padding-top:15px;font-size:9.5px;line-height:20px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.lhx-heatWeekday{overflow:hidden}
.lhx-heatMonths{display:grid;column-gap:3px;font-size:9px;line-height:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:visible}
.lhx-heatMonths span{grid-row:1}
.lhx-heatGrid{display:grid;grid-template-rows:repeat(7,20px);grid-auto-flow:column;gap:3px}
.lhx-heatBlank{width:20px;height:20px}
.lhx-heatCell{width:20px;height:20px;padding:0;border:1px solid transparent;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);color:var(--dsw-alias-label-secondary);font:inherit;font-size:9.5px;line-height:1;display:grid;place-items:center;cursor:pointer;position:relative;font-variant-numeric:tabular-nums}
.lhx-heatCell[data-state="0"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,transparent)}
.lhx-heatCell[data-state="-1"],.lhx-heatCell[data-state="1"]{background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent)}
.lhx-heatCell[data-state="3"]{background:repeating-linear-gradient(45deg,color-mix(in srgb,var(--dsw-alias-state-warn-primary) 26%,transparent) 0 2px,transparent 2px 4px);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-warn-primary) 34%,transparent)}
.lhx-heatCell[data-today="true"]{box-shadow:0 0 0 1.5px var(--dsw-alias-brand-primary)}
.lhx-heatCell:disabled{cursor:default}
.lhx-heatCell:not(:disabled):hover{filter:brightness(1.12)}
.lhx-heatCell:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.lhx-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.lhx-heatFoot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.lhx-legend{display:flex;flex-wrap:wrap;align-items:center;gap:10px;font-size:10.5px;color:var(--dsw-alias-label-secondary)}
.lhx-legendItem{display:inline-flex;align-items:center;gap:4px}
.lhx-swatch{display:inline-block;width:9px;height:9px;border-radius:2px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent)}
.lhx-swatch[data-kind="missed"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,transparent)}
.lhx-swatch[data-kind="skipped"]{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-warn-primary) 34%,transparent)}
.lhx-streaks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.lhx-streakRow{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px}
.lhx-streakLength{font-weight:600;font-variant-numeric:tabular-nums}
.lhx-streakRange{font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.lhx-banner{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 34%,transparent);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-primary)}
.lhx-link{padding:0;border:0;background:0 0;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11.5px;text-decoration:underline;cursor:pointer}
.lhx-loading{padding:18px 2px}
.lhx-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;max-width:760px;margin:8px auto 0;padding-top:6px;font-size:10.5px;color:var(--dsw-alias-label-secondary);flex:none}
.lhx-footState{display:inline-flex;align-items:center;gap:5px}
.lhx-footState::before{content:"";width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}
.lhx-footState[data-error="true"]::before{background:var(--dsw-alias-state-warn-primary)}
.lhx-footHint{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lhx-overlay{position:fixed;inset:0;z-index:40;display:grid;place-items:center;padding:20px;background:color-mix(in srgb,#000 34%,transparent)}
.lhx-dialog{width:min(460px,100%);max-height:calc(100vh - 40px);overflow:auto;display:flex;flex-direction:column;gap:12px;padding:16px 18px 14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);box-shadow:0 20px 48px color-mix(in srgb,#000 34%,transparent)}
.lhx-dialogHead{display:flex;align-items:center;justify-content:space-between;gap:10px}
.lhx-dialogTitle{margin:0;font-size:14px;font-weight:600}
.lhx-dialogActions{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:2px}
.lhx-field{display:flex;flex-direction:column;gap:5px}
.lhx-fieldLabel{font-size:11.5px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.lhx-input{padding:6px 9px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;outline:0}
.lhx-input:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent)}
.lhx-number{width:64px}
.lhx-schedule{display:flex;flex-wrap:wrap;gap:6px}
.lhx-chip{padding:4px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;cursor:pointer}
.lhx-chip[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);color:var(--dsw-alias-label-primary)}
.lhx-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.lhx-custom{display:flex;flex-wrap:wrap;gap:10px;margin-top:4px}
.lhx-inlineField{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.lhx-swatches{display:flex;flex-wrap:wrap;gap:7px}
.lhx-swatchBtn{width:20px;height:20px;padding:0;border-radius:50%;border:2px solid transparent;cursor:pointer;box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2)}
.lhx-swatchBtn[aria-pressed="true"]{border-color:var(--dsw-alias-label-primary);box-shadow:0 0 0 2px var(--dsw-alias-bg-overlay),inset 0 0 0 1px color-mix(in srgb,#000 14%,transparent)}
.lhx-swatchBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.lhx-problem{margin:0;font-size:11.5px;color:var(--dsw-alias-state-error-primary)}
.lhx-confirm{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 12px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 34%,transparent);border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);font-size:11.5px;line-height:16px}
.lhx-confirm p{margin:0}
.lhx-confirmActions{display:flex;gap:6px;flex:none}
@media (max-width:720px){
  .lhx-root{padding:18px 14px 16px}
  .lhx-overview{flex-direction:column;align-items:stretch}
  .lhx-overviewStats{grid-template-columns:repeat(2,minmax(0,1fr))}
  .lhx-row{flex-wrap:wrap}
  .lhx-week{order:3;width:100%;justify-content:flex-start;padding-left:44px}
  .lhx-rowScore{display:none}
  .lhx-detailActions{flex-wrap:wrap}
  .lhx-footHint{display:none}
}
@media (prefers-reduced-motion:reduce){.lhx-root *{animation:none!important;transition:none!important}}
`;

    function StyleSheet() {
      return h('style', null, CSS);
    }

    /* ------------------------------------------------------------------ *
     * Client plugin
     * ------------------------------------------------------------------ */

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS);

        // Load once at boot so the sidebar dot can report an open day even
        // before the panel is opened.
        void store.load();

        ctx.effect(() => {
          const disposeZh = ctx.locale.register(NS, 'zh', ZH);
          const disposeEn = ctx.locale.register(NS, 'en', EN);
          return () => {
            disposeZh();
            disposeEn();
          };
        }, 'loop-habits: locale dictionaries');

        function PanelWithStyles(props) {
          return h(React.Fragment, null, h(StyleSheet), h(LoopHabitsPanel, props));
        }

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 61,
          locale: NS,
          label: () => t('sidebarLabel'),
        }, LoopIcon));

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({
            getLocale: () => ctx.locale.getLocale().active,
            translate: t,
          }),
        }, PanelWithStyles));
      },
    };
  },
});
