import { checkPhoto, warmUp, normalise } from "./gate.js";
import { fidelity, labToHex, garmentColour } from "./fidelity.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const inr = (n) => "₹" + Number(n).toLocaleString("en-IN");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const S = {
  cfg: null, items: new Map(),
  person: null,       // {demo} | {photo}
  personSrc: null,    // url to show
  closetKey: null,
  plan: null, look: null, steps: [], run: 0,
  mine: [],           // pieces the user photographed (kept 24 h on the server)
  // owner token from /api/photo or /api/closet/item: only its holder can use or delete what was uploaded with it (this tab only)
  product: new URLSearchParams(location.search).get("product"), // arrived from a store's "Complete the look on me" button
};

const EXAMPLES = [
  "My friend's beach wedding in Goa this Saturday, budget ₹5,000",
  "Final-round interview at a fintech in Bengaluru on Monday",
  "Weekend trip to Shimla, lots of walking",
  "Diwali puja at my in-laws' in Delhi, nothing too loud",
];

// ---------- navigation ----------
function go(id) {
  $$(".view").forEach((v) => v.toggleAttribute("data-active", v.id === id));
  window.scrollTo({ top: 0, behavior: "smooth" });
  history.replaceState(null, "", id === "v-who" ? "/" : `#${id.slice(2)}`);
}
$$("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));

function ownerHeaders() { const t = store("owner"), j = store("judge"); return { ...(t ? { "x-owner": t } : {}), ...(j ? { "x-judge": j } : {}) }; }
function keepOwner(t) { if (typeof t === "string" && /^[a-f0-9]{64}$/.test(t)) { store("owner", t); $("#forget").hidden = false; } }

async function api(path, body, opts = {}) {
  const r = await fetch(path, body === undefined ? { ...opts, headers: { ...ownerHeaders(), ...(opts.headers || {}) } }
    : { method: "POST", headers: { "content-type": "application/json", ...ownerHeaders(), ...(opts.headers || {}) }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, ...d };
}

// ---------- 1. who ----------
async function init() {
  S.cfg = await api("/api/config");
  if (S.cfg.judge) { const b = document.createElement("p"); b.className = "judge-note"; b.textContent = S.cfg.judgeLeft ? `Judge access: ${S.cfg.judgeLeft} live try-on${S.cfg.judgeLeft === 1 ? "" : "s"} left for you today. Looks marked “Opens at once” use none.` : "Judge access: no live try-ons left today. Looks marked “Opens at once” still work."; $(".foot").prepend(b); }
  if (S.product && !S.cfg.catalog.some((i) => i.id === S.product)) S.product = null;
  if (S.product) {
    const pr = S.cfg.catalog.find((i) => i.id === S.product);
    $("#v-who .lede").innerHTML = `You're trying the <strong>${esc(pr.title)}</strong> (${inr(pr.price)}). Pick who's getting dressed and we'll pair it with what's already in the closet.`;
  }
  for (const i of S.cfg.catalog) S.items.set(i.id, i);
  for (const c of Object.values(S.cfg.closets)) for (const i of c.items) S.items.set(i.id, i);
  const list = $("#who-list");
  for (const [key, c] of Object.entries(S.cfg.closets)) {
    const b = document.createElement("button");
    b.className = "who-card card";
    b.innerHTML = `<img src="/m/${c.model}.jpg" alt="" loading="lazy"><span><strong>${c.model[0].toUpperCase() + c.model.slice(1)}</strong><small>Demo model · ${c.items.length} pieces in closet</small></span>`;
    b.addEventListener("click", () => choose({ demo: c.model }, `/m/${c.model}.jpg`, key));
    list.append(b);
  }
  $("#chips").append(...EXAMPLES.map((t) => {
    const c = document.createElement("button"); c.type = "button"; c.className = "chip"; c.textContent = t;
    c.addEventListener("click", () => { $("#occasion").value = t; $("#occasion").focus(); });
    return c;
  }));
}

function choose(person, src, closetKey) {
  S.person = person; S.personSrc = src; S.closetKey = closetKey;
  $("#me-strip").innerHTML = `<img src="${src}" alt=""><span>${"demo" in person ? `Dressing <strong>${person.demo[0].toUpperCase() + person.demo.slice(1)}</strong> (demo model)` : "Dressing <strong>you</strong>"} · ${"demo" in person ? S.cfg.closets[closetKey].label : `using ${S.cfg.closets[closetKey].label} as a sample closet`}</span>`;
  renderCloset();
  api("/api/warm", { person }); // free upload now, so the first try-on starts faster
  if (S.product) return completeLook();
  go("v-occasion");
}

function renderCloset() {
  const c = S.cfg.closets[S.closetKey];
  const all = [...S.mine, ...c.items];
  $("#closet-count").textContent = `· ${all.length} pieces${S.mine.length ? ` (${S.mine.length} added by you)` : ""}`;
  $("#closet-grid").innerHTML = all.map((i) => `<figure class="${i.id.startsWith("u-") ? "mine" : ""}"><img src="${i.img}" alt="" loading="lazy"><figcaption>${esc(i.title)}</figcaption></figure>`).join("");
}

// add a piece you own: normalise + measure colour on the phone, store 24 h on the server
let pieceBlob = null;
$("#piece-file").addEventListener("change", async () => {
  const f = $("#piece-file").files?.[0]; if (!f) return;
  const { blob } = await normalise(f, 1200);
  pieceBlob = blob;
  $("#piece-img").src = URL.createObjectURL(blob);
  $("#piece-form").hidden = false; $("#piece-title").focus();
});
$("#piece-save").addEventListener("click", async () => {
  const title = $("#piece-title").value.trim();
  if (!pieceBlob || title.length < 2) { $("#piece-title").focus(); return; }
  const img = $("#piece-img");
  if (!img.complete) await new Promise((r) => (img.onload = r));
  const lab = garmentColour(img);
  const r = await fetch("/api/closet/item", { method: "POST", body: pieceBlob, headers: { "content-type": "image/jpeg", ...ownerHeaders(),
    "x-kind": $("input[name=kind]:checked").value, "x-title": encodeURIComponent(title), "x-color": lab ? labToHex(lab) : "#888888", "x-color-name": "your" } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { toast(d.title || d.error || "Couldn't add that piece."); return; }
  keepOwner(d.owner);
  S.mine.unshift(d.item); S.items.set(d.item.id, d.item);
  d.item.addedAt = Date.now(); store("mine", JSON.stringify(S.mine));
  pieceBlob = null; $("#piece-form").hidden = true; $("#piece-title").value = ""; $("#piece-file").value = "";
  renderCloset(); toast(`Added: ${title}. It's in your closet for this visit and deleted from our server after 24 hours.`);
});

// own photo flow
const fileIn = $("#photo");
fileIn.addEventListener("click", () => warmUp());
fileIn.addEventListener("change", async () => {
  const f = fileIn.files?.[0];
  if (!f) return;
  $("#consent").hidden = false;
  $("#gate").hidden = false;
  $("#gate-checks").innerHTML = `<li class="pending">Checking your photo on this device…</li>`;
  $("#gate-use").disabled = true;
  const prev = $("#gate-img"); prev.onload = null; prev.src = URL.createObjectURL(f);
  const res = await checkPhoto(f);
  S.gate = res;
  const url = URL.createObjectURL(res.blob);
  $("#gate-img").src = url;
  $("#gate-img").onload = () => drawPose(res.pose);
  $("#gate-checks").innerHTML = res.checks.map((c) => `<li class="${c.pass ? "pass" : "fail"}"><b>${c.pass ? "✓" : "!"}</b> ${c.label}${c.pass ? "" : `<small>${c.tip}</small>`}</li>`).join("");
  updateGateButton();
});
$("#consent-box").addEventListener("change", updateGateButton);
function updateGateButton() { $("#gate-use").disabled = !(S.gate?.ok && $("#consent-box").checked); }
$("#gate-retry").addEventListener("click", () => { fileIn.value = ""; fileIn.click(); });

function drawPose(p) {
  const img = $("#gate-img"), c = $("#gate-pose");
  c.width = img.clientWidth; c.height = img.clientHeight;
  const g = c.getContext("2d"); g.clearRect(0, 0, c.width, c.height);
  if (!p) return;
  const E = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
  g.strokeStyle = "#c4552d"; g.lineWidth = 3; g.lineCap = "round";
  for (const [a, b] of E) { g.beginPath(); g.moveTo(p[a].x * c.width, p[a].y * c.height); g.lineTo(p[b].x * c.width, p[b].y * c.height); g.stroke(); }
}

$("#gate-use").addEventListener("click", async () => {
  const btn = $("#gate-use"); btn.disabled = true; btn.textContent = "Uploading…";
  const r = await fetch("/api/photo", { method: "POST", headers: { "content-type": "image/jpeg", "x-consent": "adult-self", ...ownerHeaders() }, body: S.gate.blob });
  const d = await r.json().catch(() => ({}));
  btn.textContent = "Use this photo";
  if (!r.ok) { toast(d.title ? `${d.title}. ${d.fix}` : "Upload failed, please try again."); btn.disabled = false; return; }
  const fit = $("input[name=fit]:checked").value;
  const closetKey = Object.entries(S.cfg.closets).find(([, c]) => c.wears.includes(fit))?.[0] ?? Object.keys(S.cfg.closets)[0];
  keepOwner(d.owner);
  store("photo", d.photo);
  choose({ photo: d.photo }, URL.createObjectURL(S.gate.blob), closetKey);
});

$("#forget").addEventListener("click", async () => {
  // the server deletes everything this tab's owner token uploaded or rendered (photo, pieces, every try-on from them)
  const r = await api("/api/forget", {});
  if (!r.ok) { toast("Couldn't delete right now. Please try again."); return; }
  S.mine = []; store("mine", null); if (S.closetKey) renderCloset();
  store("photo", null); store("owner", null);
  $("#forget").hidden = true;
  toast("Your photo, your pieces and their try-ons were deleted.");
  if (S.person && "photo" in S.person) { S.person = null; go("v-who"); }
});

// ---------- 2 + 3. plan ----------
const STEP_LABEL = { understand: "Reading your brief", weather: "Checking the forecast", closet: "Looking through your closet", shortlist: "Scoring every outfit", choose: "Choosing three looks" };

$("#occasion-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const occasion = $("#occasion").value.trim();
  if (occasion.length < 4) return;
  go("v-looks");
  $("#looks").innerHTML = ""; $("#brief").innerHTML = "";
  const tr = $("#trace");
  tr.innerHTML = Object.entries(STEP_LABEL).map(([k, v]) => `<li data-k="${k}"><span class="dot"></span>${v}<small></small></li>`).join("");
  let i = 0;
  const ticker = setInterval(() => { const li = tr.children[i]; if (li && i < tr.children.length - 1) { li.classList.add("run"); i++; } }, 700);
  tr.children[0].classList.add("run");
  const r = await api("/api/plan", { occasion, closet: S.closetKey, mine: S.mine.map((i) => i.id), demo: !!S.person?.demo });
  clearInterval(ticker);
  if (!r.ok) { tr.innerHTML = `<li class="fail">${r.error || "Couldn't plan right now, please try again."}</li>`; return; }
  S.plan = r;
  for (const i of r.mine || []) S.items.set(i.id, i);
  for (const t of r.trace) {
    const li = tr.querySelector(`[data-k="${t.step}"]`);
    if (li) { li.className = "done"; li.querySelector("small").textContent = `${t.detail.replace(/^(groq|gemini): /, "")}${t.ms ? ` · ${(t.ms / 1000).toFixed(1)} s` : ""}`; }
  }
  const total = r.trace.find((t) => t.step === "total");
  const b = r.brief;
  $("#brief").innerHTML = `<p class="kicker">Your brief</p><h2>${esc(occasion)}</h2>
    <div class="tags">${b.dressCode ? `<span>${esc(b.dressCode)}</span>` : ""}${r.weather ? `<span>${r.weather.tMin}–${r.weather.tMax}°C in ${esc(r.weather.place.split(",")[0])}${r.weather.rainChance >= 40 ? ` · ${r.weather.rainChance}% rain` : ""}</span>` : ""}${b.budget ? `<span>New pieces under ${inr(b.budget)}</span>` : ""}<span>Planned in ${(total.ms / 1000).toFixed(1)} s</span></div>`;
  renderLooks(r.looks);
});

// store entry point: the product the shopper was looking at + their closet
async function completeLook() {
  go("v-looks");
  $("#trace").innerHTML = `<li class="run"><span class="dot"></span>Pairing it with your closet</li>`;
  $("#looks").innerHTML = "";
  const r = await api("/api/complete", { closet: S.closetKey, product: S.product, mine: S.mine.map((i) => i.id) });
  if (!r.ok) { $("#trace").innerHTML = `<li class="fail">That product isn't available for try-on.</li>`; return; }
  for (const i of r.mine || []) S.items.set(i.id, i);
  $("#trace").innerHTML = "";
  $("#brief").innerHTML = `<p class="kicker">From the store</p><h2>Complete the look: ${esc(r.product.title)}</h2>
    <div class="tags"><span>${inr(r.product.price)}</span><span>Paired with ${S.cfg.closets[S.closetKey].items.length + S.mine.length} pieces you own</span></div>`;
  renderLooks(r.looks);
}

function renderLooks(looks) {
  const box = $("#looks"); box.innerHTML = "";
  api("/api/warm", { person: S.person, garments: looks[0]?.items ?? [] }); // free uploads; the likely first try-on starts sooner
  looks.forEach((l, n) => {
    const el = $("#t-look").content.firstElementChild.cloneNode(true);
    el.querySelector(".collage").innerHTML = l.items.map((id) => { const i = S.items.get(id); return `<figure class="${i.source}"><img src="${i.img}" alt="${esc(i.title)}" loading="lazy"><figcaption>${i.source === "closet" ? "Yours" : inr(i.price)}</figcaption></figure>`; }).join("");
    el.querySelector("h3").textContent = `${n + 1}. ${l.name}`;
    el.querySelector(".why").textContent = l.why;
    el.querySelector(".note").textContent = l.note ? `Tip: ${l.note}` : "";
    el.querySelector(".cost").innerHTML = l.buy.length ? `Buy ${l.buy.length} piece${l.buy.length > 1 ? "s" : ""} · <strong>${inr(l.total)}</strong>` : `<strong>All from your closet</strong>`;
    el.querySelector(".see").addEventListener("click", () => fit(l));
    box.append(el);
  });
  // tell people which looks need no live try-on (demo models only)
  if (S.person?.demo && looks.length) api("/api/saved", { person: S.person, looks: looks.map((l) => l.items) }).then((r) => {
    (r.saved || []).forEach((yes, n) => { const h = box.children[n]?.querySelector("h3"); if (yes && h) h.insertAdjacentHTML("afterend", `<p class="saved">Opens at once</p>`); });
  }).catch(() => {});
}

// ---------- 4. fitting room: chained, progressive try-on ----------
async function fit(look) {
  S.look = { ...look, items: [...look.items] };
  go("v-fit");
  $("#fit-title").textContent = look.name;
  api("/api/warm", { person: S.person, garments: look.items }).catch(() => {}); // free uploads of this look's pieces while the first layer draws
  await renderChain(0);
}

function personRefFor(stepIdx) { return stepIdx === 0 ? S.person : { step: S.steps[stepIdx - 1].key }; }
function srcFor(stepIdx) { return stepIdx < 0 ? S.personSrc : `/r/${S.steps[stepIdx].key}.jpg`; }

async function renderChain(from) {
  const run = ++S.run;
  const ids = S.look.items;
  S.steps = S.steps.slice(0, from);
  $("#stage-base").src = S.personSrc;
  showStage(from === 0 ? S.personSrc : srcFor(from - 1));
  $("#compare").hidden = true; $("#download").hidden = true; $("#share").hidden = true;
  renderLayers();
  renderBuy();
  for (let i = from; i < ids.length; i++) {
    if (run !== S.run) return;
    const item = S.items.get(ids[i]);
    const st = { id: item.id, state: "start", t0: performance.now() };
    S.steps[i] = st; renderLayers();
    setProgress(`Putting on the ${item.title.toLowerCase()}…`, i, ids.length);
    let r = await api("/api/step", { person: personRefFor(i), garment: item.id });
    st.key = r.key;
    while (r.status === "pending" && run === S.run) {
      st.state = "pending"; renderLayers();
      await sleep(2500);
      r = await api(`/api/step/${st.key}`);
    }
    if (run !== S.run) return;
    if (r.status !== "success") {
      st.state = "failed"; st.err = r.title ? `${r.title}. ${r.fix || ""}` : (r.message || "Try-on failed.");
      renderLayers(); setProgress("", ids.length, ids.length);
      return;
    }
    st.state = "done"; st.cached = !!r.cached; st.ms = r.cached ? 0 : (r.ms ?? performance.now() - st.t0); st.wall = performance.now() - st.t0;
    renderLayers();
    const src = srcFor(i);
    await preload(src);
    showStage(src);
    fidelity(i === 0 ? S.personSrc : srcFor(i - 1), src, item.img).then((f) => { st.fid = f; renderLayers(); }).catch(() => {});
  }
  setProgress("", ids.length, ids.length);
  const final = srcFor(ids.length - 1);
  $("#download").href = final; $("#download").hidden = false;
  $("#compare").hidden = false; $("#compare").value = 100; compare();
  if (navigator.share) $("#share").hidden = false;
}

function preload(src) { return new Promise((r) => { const i = new Image(); i.onload = i.onerror = r; i.src = src; }); }
function showStage(src) { const img = $("#stage-img"); img.classList.remove("in"); void img.offsetWidth; img.src = src; img.classList.add("in"); }
function setProgress(text, i, n) { $("#stage-progress").innerHTML = text ? `<span>${text}</span><i style="width:${Math.round((i / n) * 100)}%"></i>` : ""; }

function renderLayers() {
  const ids = S.look.items;
  $("#layers").innerHTML = ids.map((id, i) => {
    const it = S.items.get(id), st = S.steps[i];
    const status = !st ? `<span class="muted">waiting</span>` : st.state === "done" ? `<span class="ok">${st.cached ? "instant (saved)" : `${(st.wall / 1000).toFixed(1)} s`}</span>`
      : st.state === "failed" ? `<span class="bad">${esc(st.err)}</span>` : `<span class="spin">rendering…</span>`;
    const fid = st?.fid ? `<span class="fid" title="How close the rendered colour is to the product photo"><i style="background:${labToHex(st.fid.garment)}"></i><i style="background:${labToHex(st.fid.rendered)}"></i>colour ${st.fid.score}%</span>` : "";
    return `<li class="${st?.state || ""}"><img src="${it.img}" alt=""><div><strong>${esc(it.title)}</strong><small>${it.source === "closet" ? "Yours" : inr(it.price)} · layer ${i + 1}</small>${status}${fid}</div><button class="ghost small swap" data-i="${i}">Swap</button></li>`;
  }).join("");
  $$("#layers .swap").forEach((b) => b.addEventListener("click", () => swapMenu(Number(b.dataset.i), b)));
}

function swapMenu(i, anchor) {
  const cur = S.items.get(S.look.items[i]);
  const wears = S.cfg.closets[S.closetKey].wears;
  const closetIds = new Set(S.cfg.closets[S.closetKey].items.map((x) => x.id));
  S.mine.forEach((x) => closetIds.add(x.id));
  const alts = [...S.items.values()].filter((x) => x.kind === cur.kind && x.id !== cur.id && (wears.includes(x.fit) || x.id.startsWith("u-")) && (x.source === "shop" || closetIds.has(x.id)));
  document.querySelector(".swap-menu")?.remove();
  const m = document.createElement("div"); m.className = "swap-menu card";
  m.innerHTML = `<p>Swap the ${esc(cur.title.toLowerCase())} for…</p>` + alts.map((a) => `<button data-id="${a.id}"><img src="${a.img}" alt=""><span>${esc(a.title)}<small>${a.source === "closet" ? "Yours" : inr(a.price)}</small></span></button>`).join("");
  anchor.closest("li").after(m);
  $$("button", m).forEach((b) => b.addEventListener("click", () => {
    S.look.items[i] = b.dataset.id; m.remove();
    renderChain(i); // earlier layers are reused, so only the changed layer onward is re-rendered
  }));
}

function renderBuy() {
  const buy = S.look.items.map((id) => S.items.get(id)).filter((i) => i.source === "shop");
  const own = S.look.items.length - buy.length;
  $("#buy").innerHTML = buy.length
    ? `<p><strong>You own ${own} of ${S.look.items.length}.</strong> Buy only: ${buy.map((i) => `${esc(i.title)} (${inr(i.price)})`).join(", ")} · total <strong>${inr(buy.reduce((a, i) => a + i.price, 0))}</strong></p>`
    : `<p><strong>Nothing to buy.</strong> This whole look is already in your closet.</p>`;
}

function compare() {
  const v = Number($("#compare").value);
  $("#stage-img").style.clipPath = `inset(0 ${100 - v}% 0 0)`;
}
$("#compare").addEventListener("input", compare);
$("#share").addEventListener("click", async () => {
  try {
    const blob = await (await fetch($("#download").href)).blob();
    await navigator.share({ files: [new File([blob], "dresscode-look.jpg", { type: blob.type })], title: "My Dresscode look" });
  } catch { /* cancelled */ }
});

// ---------- utils ----------
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function toast(t) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 4200); }
// this tab only (sessionStorage): the owner token, the photo id and your pieces
function store(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { return null; } }
// Judges' link (?judge=<code>, from the testing instructions): keep the code for this tab and take it out of the address bar.
try {
  const u = new URL(location.href), j = u.searchParams.get("judge");
  if (j && /^[A-Za-z0-9_-]{16,64}$/.test(j)) store("judge", j);
  if (j !== null) { u.searchParams.delete("judge"); history.replaceState(null, "", u.pathname + u.search + u.hash); }
} catch { /* no judge link */ }
try { localStorage.removeItem("photo"); localStorage.removeItem("mine"); } catch { /* older versions kept these */ }
if (store("owner")) $("#forget").hidden = false;
try { S.mine = JSON.parse(store("mine") || "[]").filter((i) => Date.now() - (i.addedAt || 0) < 23 * 3600e3); S.mine.forEach((i) => S.items.set(i.id, i)); } catch { S.mine = []; }

init().catch(() => toast("Couldn't load. Please refresh."));
