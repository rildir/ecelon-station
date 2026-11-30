// JS Study: talking to the tutor. One place draws the tutor's answer, shows that it is thinking (with the seconds
// and a way to give up), and lets the learner ask a follow-up question about that same answer. A conversation is a
// plain object the caller keeps ({ base, msgs }), so it is still there when the view is drawn again.
//   base: what the first answer is about, as the server's /api/study/tutor takes it ({ kind: "why", questionId, … })
//   msgs: [{ who: "tutor" | "me", text }] or, for a graded answer, { who: "tutor", grade }
import { t } from "./i18n.js";
import { renderTutorText, inlineMd as inline } from "./study-core.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const list = (title, items) => (items.length ? `<h5>${esc(title)}</h5><ul>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</ul>` : "");

function gradeHtml(g) {
  return `<p class="st-score"><b>${g.score}</b> / 100</p>` + list(t("What was right"), g.good) + list(t("What was missing"), g.missing) +
    (g.better ? `<h5>${esc(t("A stronger version of your answer"))}</h5><p>${inline(g.better)}</p>` : "");
}
const gradeText = (g) => `Score ${g.score}/100. Right: ${g.good.join("; ") || "-"}. Missing: ${g.missing.join("; ") || "-"}. Better: ${g.better}`;

// follow-ups that are one tap away; the text is what is sent to the tutor
const SUGGEST = () => [t("Give me another example"), t("Explain it more simply"), t("Why does it work this way?")];
const SEND = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function createTutor({ api, toast, lang, codeBlock }) {
  /** One question to the tutor. Resolves to the answer, or to null when it failed or was given up. */
  async function ask(body, signal) {
    try { return await api("/api/study/tutor", { method: "POST", body: { ...body, lang: lang() }, signal }); }
    catch (e) { if (e.name !== "AbortError") toast(e.message, "bad"); return null; }
  }

  /** Draws a conversation into `host` and keeps it going. Starts it when it has no answer yet. */
  function mount(host, talk) {
    let waiting = null; // { ctrl, since, timer } while an answer is on its way
    const msg = (m) => (m.who === "me" ? `<div class="st-t-me">${esc(m.text)}</div>`
      : `<div class="st-t-msg">${m.grade ? gradeHtml(m.grade) : renderTutorText(m.text, codeBlock)}</div>`);
    const draw = () => {
      const draft = host.querySelector(".st-t-form textarea")?.value || "";
      host.hidden = false;
      host.innerHTML = `<div class="st-tutor"><div class="st-t-h"><i></i>${esc(t("Tutor"))}</div><div class="st-t-log">` +
        talk.msgs.map(msg).join("") +
        (waiting ? `<p class="st-wait" role="status"><span class="st-dots"><i></i><i></i><i></i></span><span>${esc(t("The tutor is thinking…"))}</span> <span class="st-secs">0</span> ${esc(t("s"))} <button type="button" class="st-link" data-tutor="stop">${esc(t("Give up"))}</button></p>` : "") +
        (!waiting && !talk.msgs.length ? `<p><button type="button" class="btn sm" data-tutor="retry">${esc(t("Try again"))}</button></p>` : "") +
        `</div>` +
        (!waiting && talk.msgs.length ? `<div class="st-t-foot"><div class="st-t-chips">${SUGGEST().map((s) => `<button type="button" data-tutor="chip">${esc(s)}</button>`).join("")}</div>` +
          `<form class="st-t-form"><textarea rows="1" maxlength="600" placeholder="${esc(t("Ask something about this answer"))}" aria-label="${esc(t("Ask a follow-up question"))}">${esc(draft)}</textarea>` +
          `<button type="submit" class="st-t-send" aria-label="${esc(t("Ask"))}" title="${esc(t("Ask"))}">${SEND}</button></form></div>` : "") +
        `</div>`;
      const ta = host.querySelector(".st-t-form textarea");
      if (ta) { const fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 160) + "px"; }; ta.oninput = fit; fit(); }
    };
    async function send(body, mine) {
      if (waiting) return;
      if (mine) talk.msgs.push({ who: "me", text: mine });
      const ctrl = new AbortController(), since = Date.now();
      waiting = { ctrl, timer: setInterval(() => { const el = host.querySelector(".st-secs"); if (el) el.textContent = String(Math.round((Date.now() - since) / 1000)); }, 1000) };
      draw();
      const r = await ask(body, ctrl.signal);
      clearInterval(waiting.timer); waiting = null;
      if (r?.grade) talk.msgs.push({ who: "tutor", grade: r.grade }); else if (r?.text) talk.msgs.push({ who: "tutor", text: r.text });
      else if (mine) talk.msgs.pop(); // the question got no answer: take it back so it can be asked again
      if (!host.isConnected) return;
      draw(); talk.onChange?.();
      host.querySelector(".st-t-form textarea")?.focus({ preventScroll: true });
    }
    const first = () => send(talk.base);
    const follow = (q) => {
      q = q.trim(); if (!q || waiting) return;
      const thread = talk.msgs.map((m) => ({ who: m.who, text: m.grade ? gradeText(m.grade) : m.text }));
      const ta = host.querySelector(".st-t-form textarea"); if (ta) ta.value = "";
      send({ kind: "follow", base: talk.base, thread, ask: q }, q);
    };
    host.onclick = (e) => {
      const b = e.target.closest("[data-tutor]"); if (!b) return;
      if (b.dataset.tutor === "stop") waiting?.ctrl.abort();
      else if (b.dataset.tutor === "chip") follow(b.textContent);
      else first();
    };
    host.onsubmit = (e) => { e.preventDefault(); follow(e.target.querySelector("textarea").value); };
    // Enter asks, Shift+Enter starts a new line
    host.onkeydown = (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing || !e.target.matches?.(".st-t-form textarea")) return;
      e.preventDefault(); follow(e.target.value);
    };
    if (talk.msgs.length) draw(); else first();
  }
  return { ask, mount };
}
