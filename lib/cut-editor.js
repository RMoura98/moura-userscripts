// Picks a part of a video: From and Until boxes, chapters, and a timeline with frames.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs dom.js and format.js, and the dialog styles of download-dialog.js.

// eslint-disable-next-line no-unused-vars
var MouraCut = (() => {
  'use strict';

  const { el } = MouraDom;
  const { formatTime, formatMoment, parseTime } = MouraFormat;

  const GIF_MAX_SECONDS = 30; // the helper has the same limit
  // Goes with the styles of download-dialog.js.
  const css = `
    .cut { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
    .time { position: relative; display: flex; align-items: center; gap: 8px; }
    .time input { min-width: 0; padding-right: 48px; }
    .now { position: absolute; right: 4px; height: 28px; padding: 0 8px; border-radius: 6px; color: var(--link); font-weight: 500; font-size: 12px; }
    .now:hover { background: var(--fill-hover); }
    .timeline-box { margin-bottom: 12px; }
    .timeline { position: relative; height: 45px; margin: 0 6px; border-radius: 4px; background: var(--fill-hover); cursor: pointer; touch-action: none; user-select: none; }
    .strip { display: flex; height: 100%; border-radius: 4px; overflow: hidden; }
    .strip div { flex: none; height: 100%; background-repeat: no-repeat; }
    .marks i { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(255,255,255,.7); }
    .shade { position: absolute; top: 0; bottom: 0; background: var(--base); opacity: .75; }
    .range { position: absolute; top: 0; bottom: 0; box-shadow: inset 0 3px var(--link), inset 0 -3px var(--link); }
    .handle { position: absolute; top: -2px; bottom: -2px; width: 12px; margin-left: -6px; border-radius: 4px; background: var(--link); cursor: ew-resize; }
    .handle::after { content: ''; position: absolute; left: 5px; top: 15px; bottom: 15px; width: 2px; border-radius: 1px; background: var(--base); }
    .mouse .handle { outline: none; }
    .invalid .range, .invalid .handle { opacity: .4; }
    .preview { position: absolute; bottom: calc(100% + 8px); z-index: 2; border-radius: 8px; overflow: hidden; background: #000; color: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.4); pointer-events: none; }
    .frame { background-repeat: no-repeat; }
    .at { min-width: 48px; text-align: center; font: 500 12px/20px var(--font); }
    .ends { display: flex; justify-content: space-between; margin: 4px 6px 0; }
  `;

  // { start, end } in seconds, null for the whole video, or a thrown message for the user.
  function readCut({ from, until }, seconds, gif) {
    let [start, end] = [parseTime(from), parseTime(until)];
    if (Number.isNaN(start) || Number.isNaN(end)) throw new Error('Write the cut times like 1:23 or 1:02:03.');
    if (seconds && start >= seconds) throw new Error(`The cut starts after the video ends (${formatTime(seconds)}).`);
    if (seconds && end >= seconds) end = null;
    if (!start) start = null;
    if (end !== null && end <= (start || 0)) throw new Error('The cut has to end after it starts.');
    if (gif) {
      end ??= seconds || null;
      if (end === null || end - (start || 0) > GIF_MAX_SECONDS) throw new Error(`A GIF can be up to ${GIF_MAX_SECONDS} seconds long.`);
    }
    return start === null && end === null ? null : { start, end };
  }

  // The From and Until boxes, chapters and the timeline. They all edit the same two times.
  // video: { seconds, storyboard, chapters }, cut: { from, until } as typed, now: reads the player's time.
  function cutEditor({ video, cut, gif, now, onchange }) {
    const { seconds, chapters = [] } = video;
    if (gif && !cut.from && !cut.until && seconds) {
      const at = Math.max(0, Math.min(now?.() || 0, seconds - 5));
      cut.from = formatMoment(at);
      cut.until = formatMoment(Math.min(at + 5, seconds));
    }

    const inputs = {};
    const changed = (moved) => {
      for (const key of ['from', 'until']) if (inputs[key].value !== cut[key]) inputs[key].value = cut[key];
      strip?.refresh(moved);
      if (chapterSelect) {
        chapterSelect.value = String(chapters.findIndex((c) => formatMoment(c.start) === (cut.from || '0:00')
          && formatMoment(c.end) === (cut.until || formatMoment(seconds))));
      }
      onchange();
    };
    const field = (key, name, placeholder) => {
      inputs[key] = el('input', { type: 'text', value: cut[key], placeholder, autocomplete: 'off', 'aria-label': `Cut ${name.toLowerCase()}`,
        oninput: (e) => { cut[key] = e.target.value; changed(); } });
      return el('div', { className: 'time' }, el('span', { className: 'muted' }, name), inputs[key],
        now && el('button', { className: 'now', type: 'button', title: 'Use the time the player is at', onclick: () => {
          cut[key] = formatMoment(now());
          changed();
        } }, 'Now'));
    };
    const fields = el('div', { className: 'cut' }, field('from', 'From', '0:00'), field('until', 'Until', seconds ? formatTime(seconds) : 'end'));

    const chapterSelect = !gif && chapters.length > 0 && el('select', { className: 'field', 'aria-label': 'Chapter', onchange: (e) => {
      const chapter = chapters[e.target.value];
      if (!chapter) return;
      cut.from = formatMoment(chapter.start);
      cut.until = formatMoment(chapter.end);
      changed();
    } }, el('option', { value: '-1' }, 'Choose a chapter…'),
    chapters.map((c, i) => el('option', { value: String(i) }, `${formatTime(c.start)}  ${c.title}`)));

    const strip = seconds > 1 && timeline(video, cut, gif, () => changed(true));
    changed();
    return [chapterSelect, strip?.node, fields].filter(Boolean);
  }

  // A strip of preview frames with a handle at each end of the cut.
  function timeline({ seconds, storyboard, chapters = [] }, cut, gif, onmove) {
    const step = seconds > 60 && !gif ? 1 : 0.1;
    const strip = el('div', { className: 'strip' });
    const marks = el('div', { className: 'marks' });
    const range = el('div', { className: 'range' });
    const before = el('div', { className: 'shade' });
    const after = el('div', { className: 'shade' });
    const image = el('div', { className: 'frame' });
    const time = el('div', { className: 'at' });
    const preview = el('div', { className: 'preview', hidden: true }, storyboard && image, time);
    const ends = [el('span'), el('span')];
    const bar = el('div', { className: 'timeline' }, strip, marks, before, after, range);
    let view = [0, seconds];
    let drawn = '';

    const read = () => {
      const start = parseTime(cut.from) || 0;
      const end = parseTime(cut.until) ?? seconds;
      return Number.isNaN(end) || end <= start || start >= seconds ? null : [start, Math.min(end, seconds)];
    };
    const place = (t) => Math.max(0, Math.min(100, ((t - view[0]) / (view[1] - view[0])) * 100));

    // A GIF is a sliver of a long video, so show only the two minutes around it.
    const chooseView = (times) => {
      const span = gif ? 120 : seconds;
      if (span >= seconds) return [0, seconds];
      if (times && times[0] >= view[0] && times[1] <= view[1] && view[1] - view[0] === span) return view;
      const middle = times ? (times[0] + Math.min(times[1], times[0] + span)) / 2 : 0;
      const start = Math.max(0, Math.min(middle - span / 2, seconds - span));
      return [start, start + span];
    };
    const drawStrip = () => {
      if (drawn === view.join()) return;
      drawn = view.join();
      ends[0].textContent = formatTime(view[0]);
      ends[1].textContent = formatTime(view[1]);
      marks.replaceChildren(...chapters.filter((c) => c.start > view[0] && c.start < view[1]).map((c) => {
        const mark = el('i');
        mark.style.left = `${place(c.start)}%`;
        return mark;
      }));
      if (!storyboard) return;
      const width = 45 * storyboard.ratio;
      const total = 432; // the dialog's inner width; anything past the edge is clipped
      strip.replaceChildren(...Array.from({ length: Math.ceil(total / width) }, (_, i) => {
        const cell = el('div');
        cell.style.width = `${width}px`;
        storyboard.draw(cell, view[0] + (((i + 0.5) * width) / total) * (view[1] - view[0]), seconds, width);
        return cell;
      }));
    };

    const handles = ['Start', 'End'].map((name, index) => el('div', {
      className: 'handle', role: 'slider', tabIndex: 0, 'aria-label': `${name} of the cut`, 'aria-valuemin': '0', 'aria-valuemax': String(seconds),
      onfocus: (e) => { if (e.target.matches(':focus-visible')) showPreview(index); },
      onblur: () => { preview.hidden = true; },
      onkeydown: (e) => {
        const times = read() || [0, seconds];
        const size = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
        const moves = { ArrowLeft: -size, ArrowDown: -size, ArrowRight: size, ArrowUp: size, Home: -seconds, End: seconds };
        if (!(e.key in moves)) return;
        e.preventDefault();
        bar.classList.remove('mouse');
        move(index, times[index] + moves[e.key]);
        showPreview(index);
      },
    }));
    bar.append(...handles, preview);

    const showPreview = (index) => {
      const times = read();
      if (!times) return;
      preview.hidden = false;
      time.textContent = formatMoment(times[index]);
      const width = storyboard ? Math.min(160, 90 * storyboard.ratio) : 48;
      if (storyboard) {
        image.style.width = `${width}px`;
        image.style.height = `${width / storyboard.ratio}px`;
        storyboard.draw(image, times[index], seconds, width);
      }
      const room = bar.clientWidth;
      preview.style.left = `${Math.max(0, Math.min(room - width, (place(times[index]) / 100) * room - width / 2))}px`;
    };

    const move = (index, to) => {
      const times = read() || [0, seconds];
      const gap = Math.min(1, seconds / 2);
      let value = Math.round(to / step) * step;
      value = index ? Math.max(times[0] + gap, Math.min(value, seconds)) : Math.max(0, Math.min(value, times[1] - gap));
      times[index] = value;
      // A GIF's other end follows once the clip would get too long.
      if (gif && times[1] - times[0] > GIF_MAX_SECONDS) times[1 - index] = index ? value - GIF_MAX_SECONDS : value + GIF_MAX_SECONDS;
      cut.from = times[0] > 0 ? formatMoment(times[0]) : '';
      cut.until = times[1] < seconds ? formatMoment(times[1]) : '';
      // Two empty boxes would mean "not chosen yet" for a GIF.
      if (gif && !cut.from && !cut.until) cut.until = formatMoment(seconds);
      onmove();
    };

    let dragged = null;
    const timeAt = (e) => {
      const box = bar.getBoundingClientRect();
      return view[0] + ((e.clientX - box.left) / box.width) * (view[1] - view[0]);
    };
    const drag = (e) => {
      move(dragged, timeAt(e));
      showPreview(dragged);
    };
    bar.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      const times = read() || [0, seconds];
      const at = timeAt(e);
      const pressed = handles.indexOf(e.target);
      bar.classList.add('mouse');
      dragged = pressed >= 0 ? pressed : Math.abs(at - times[0]) <= Math.abs(at - times[1]) ? 0 : 1;
      bar.setPointerCapture(e.pointerId);
      handles[dragged].focus({ preventScroll: true });
      if (pressed < 0) drag(e);
      else showPreview(dragged);
      e.preventDefault();
    });
    bar.addEventListener('pointermove', (e) => { if (dragged !== null) drag(e); });
    for (const type of ['pointerup', 'pointercancel']) {
      bar.addEventListener(type, () => {
        dragged = null;
        preview.hidden = true;
      });
    }

    const refresh = (moved) => {
      const times = read();
      if (!moved) view = chooseView(times);
      drawStrip();
      bar.classList.toggle('invalid', !times);
      const [start, end] = times || [0, seconds];
      before.style.cssText = `left:0;width:${place(start)}%`;
      after.style.cssText = `left:${place(end)}%;right:0`;
      range.style.cssText = `left:${place(start)}%;right:${100 - place(end)}%`;
      [start, end].forEach((t, i) => {
        handles[i].style.left = `${place(t)}%`;
        handles[i].setAttribute('aria-valuenow', String(t));
        handles[i].setAttribute('aria-valuetext', formatMoment(t));
      });
    };
    return { node: el('div', { className: 'timeline-box' }, bar, el('div', { className: 'ends muted' }, ends)), refresh };
  }

  return { GIF_MAX_SECONDS, css, readCut, cutEditor };
})();
