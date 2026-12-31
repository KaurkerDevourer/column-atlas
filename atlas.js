"use strict";

const $ = selector => document.querySelector(selector);
const canvas = $("#canvas");
const panel = $("#detail");
const groups = {
    int: "#3378e4", strings: "#cc4890", float: "#d67b13", bytes: "#6673bb",
    delta: "#7952e5", layout: "#0c9d8b", scan: "#e65b47", adaptive: "#699737",
};
const groupIds = Object.keys(groups);
const narrow = () => window.innerWidth <= 760;
const initial = () => new Set(narrow() ? ["delta", "fastlanes"] : [...groupIds, "fastlanes"]);
const readSaved = () => {
    try { return new Set(JSON.parse(localStorage.getItem("atlas.saved") || "[]").filter(id => topics.has(id))); }
    catch { return new Set(); }
};
const saved = readSaved();
let expanded = initial();
let section = "root";
let page = "map";
let selected = null;
let pair = null; // null: browsing, 0–1 topics: picking on the map, 2: comparison
let role = "";
let focused = false;
let positions = new Map();
let bounds;
let viewport = { x: 0, y: 0, k: 1 };

const trail = id => {
    const path = [];
    for (let item = topics.get(id); item; item = topics.get(item.parent)) path.unshift(item);
    return path;
};
const group = id => trail(id)[1]?.id || "root";
const color = id => groups[group(id)] || "#6447df";
const plural = (n, variants) => variants[new Intl.PluralRules("ru").select(n)];
const index = Object.entries(sources);
const summary = `${topics.size} ${plural(topics.size, {one:"тема", few:"темы", many:"тем"})} · ${index.length} ${plural(index.length, {one:"источник", few:"источника", many:"источников"})}`;
const tag = id => `<button class="tag colored" style="--tone:${color(id)}" data-go="${id}">${topics.get(id).name}</button>`;
const custom = '<span class="custom">Custom</span>';
function badges(item, full = false) {
    if (!item.roles.length) return "";
    return `<span class="badges">${item.roles.map(type =>
        `<b class="badge ${type.toLowerCase()}" title="${type}">${full ? type : type[0]}</b>`).join("")}</span>`;
}

// Directed dependencies only: comparison must not treat a reading path as a codec input.
function connections(id) {
    // The string "null" identifies the validity bitmap, null means overview.
    if (id === null) return { incoming: [], outgoing: [] };
    const incoming = Object.entries(uses[id] || {});
    const outgoing = Object.entries(uses).filter(([, inputs]) => inputs[id])
        .map(([target, inputs]) => [target, inputs[id]]);
    return { incoming, outgoing };
}

// Navigation includes both kinds of edge. If the same neighbour is also a
// dependency (in either direction), keep its more informative caption once.
function neighbours(item) {
    const {incoming, outgoing} = connections(item.id);
    const linked = new Set([...incoming, ...outgoing].map(([id]) => id));
    const parent = item.parent && !linked.has(item.parent) ? [[item.parent, "Вверх по ветке"]] : [];
    const children = item.children.filter(id => !linked.has(id)).map(id => [id, "Дальше по ветке"]);
    return {parent, children, incoming, outgoing};
}
function highlightRole() {
    for (const button of document.querySelectorAll("[data-role]")) {
        button.setAttribute("aria-pressed", button.dataset.role === role);
    }
    for (const p of positions.values()) {
        const match = topics.get(p.id).roles.includes(role);
        p.el.classList.toggle("muted", !!role && !match && p.id !== selected && p.id !== "root");
    }
}
const layers = `<svg width="40" height="44" viewBox="0 0 40 44" aria-hidden="true">
    <path d="M1 30 20 20 39 30 20 40Z" fill="#7956ef"/>
    <path d="M1 21 20 11 39 21 20 31Z" fill="#a28dff" stroke="#242538" stroke-width="2"/>
    <path d="M1 12 20 2 39 12 20 22Z" fill="#eeeaff" stroke="#242538" stroke-width="2"/>
</svg>`;
for (const el of document.querySelectorAll("[data-icon]")) el.outerHTML = icon(el.dataset.icon);
if (!/Mac|iPhone|iPad/.test(navigator.platform)) $(".finder kbd").textContent = "Ctrl K";

function children(id) {
    if (id === "root") {
        if (section !== "root") return [section];
        return narrow() ? ["delta", ...groupIds.filter(id => id !== "delta")] : groupIds;
    }
    return expanded.has(id) ? topics.get(id).children : [];
}

function node(id, side, caption = "") {
    const item = topics.get(id);
    const el = document.createElement("div");
    const hub = focused ? id === selected : id in groups;
    const root = id === "root" && !caption;
    el.className = `node colored ${side < 0 ? "left" : ""} ${hub ? "hub" : ""} ${root ? "root" : ""}`;
    el.style.setProperty("--tone", color(id));
    const label = root
        ? `${layers}<span>${item.name}<small>${summary}</small></span>`
        : icon(item.icon, hub ? 22 : 17) + item.name;
    const mark = saved.has(id) ? icon("save", 14).replace("<svg", '<svg class="marked"') : "";
    el.innerHTML = `<button class="card" data-go="${id}" aria-label="${item.name}">${label}${badges(item)}${id === "interblock" ? custom : ""}${mark}</button>`;
    if (caption) {
        el.classList.add("component");
        el.querySelector(".card").insertAdjacentHTML("beforeend", `<small>${caption}</small>`);
    }
    if (!focused && id !== "root" && item.children.length) {
        const open = expanded.has(id);
        const title = `${open ? "Свернуть" : "Раскрыть"}: ${item.name}`;
        el.innerHTML += `<button class="fold" data-fold="${id}" aria-label="${title}" title="${title}"
            aria-expanded="${open}">${icon(open ? "minus" : "plus", 14)}</button>`;
    }
    $("#nodes").append(el);
    const p = { id, el, side, x: 0, y: 0 };
    positions.set(id, p);
    p.kids = focused ? [] : children(id).map((child, i) => node(child, id === "root" ? (section === "root" && i < 4 ? -1 : 1) : side));
    return p;
}

// Allocate height bottom-up, then place siblings in non-overlapping intervals.
function measure(p) {
    p.w = p.el.offsetWidth;
    p.h = p.el.offsetHeight;
    p.space = Math.max(p.h + 9, p.kids.reduce((sum, kid) => sum + measure(kid), 0));
    return p.space;
}

function place(p, x, y) {
    p.x = x;
    p.y = y;
    const total = p.kids.reduce((sum, kid) => sum + kid.space, 0);
    let next = y - total / 2;
    for (const kid of p.kids) {
        const gap = p.id in groups ? 65 : 48;
        place(kid, x + p.side * (p.w / 2 + gap + kid.w / 2), next + kid.space / 2);
        next += kid.space;
    }
}

const arrowHead = `<defs><marker id="idea-tip" viewBox="0 0 10 10" refX="9" refY="5"
    markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
    <path d="M0 0 10 5 0 10 2.5 5Z" fill="#7655d8"/></marker></defs>`;
function dashed(d) {
    return `<path d="${d}" stroke="#7655d8" stroke-width="2" fill="none" stroke-dasharray="5 5"
        stroke-linecap="round" marker-end="url(#idea-tip)"/>`;
}
// Short cross-links can stay on the overview. Longer links are shown in
// the focused graph so they never run through unrelated sections.
function interblockEdges() {
    const target = positions.get("interblock");
    if (focused || !target) return "";
    let paths = "";
    const from = positions.get("zigzag");
    if (uses.interblock?.zigzag && from) {
        const signed = Math.sign(target.y - from.y);
        if (narrow()) {
            const x = from.x + from.el.offsetWidth + (from.el.querySelector(".fold") ? 16 : 1);
            const end = target.x + target.el.offsetWidth + 3;
            const rail = canvas.clientWidth - 10;
            paths += dashed(`M${x} ${from.y} H${rail-8} Q${rail} ${from.y} ${rail} ${from.y+signed*8}
                V${target.y-signed*16} Q${rail} ${target.y-signed*8} ${rail-8} ${target.y-signed*8} H${end}`);
        } else {
            const x = from.x + from.w/2 + (from.el.querySelector(".fold") ? 12 : 1);
            const end = target.x + target.w * .12;
            const y = target.y - signed * (target.h/2 + 3);
            paths += dashed(`M${x} ${from.y} H${end-26} Q${end} ${from.y} ${end} ${y}`);
        }
    }
    // On the overview, carry the mask around the outside of the right branch.
    // Hide this shortcut if newly opened topics would cross its path.
    const skip = positions.get("skip");
    if (!narrow() && uses.interblock?.skip && skip && !skip.kids.length) {
        const x = skip.x + skip.w / 2 + 13;
        const end = target.x + target.w / 2 + 3;
        const rail = end + 19;
        const obstructed = Array.from(positions.values()).some(p =>
            p.y > target.y && p.y < skip.y && p.x + p.w / 2 + 18 > rail);
        if (!obstructed && rail - x > 95) {
            paths += dashed(`M${x} ${skip.y} H${rail-14} q14 0 14 -14 V${target.y+14} q0 -14 -14 -14 H${end}`);
            paths += `<text x="${rail-25}" y="${skip.y-8}" text-anchor="end"
                font-size="13" font-weight="550" fill="#6241c3">По маске</text>`;
        }
    }
    return paths;
}
function edge(p, kid) {
    const dir = kid.side;
    const x = p.x + dir * p.w / 2;
    const y = p.y;
    const end = kid.x - dir * kid.w / 2;
    const delta = (end - x) * .52;
    const thick = p.id === "root";
    const tone = color(kid.id);
    // A continuation stays solid even when it also carries a dependency.
    // In the focused view either endpoint can be the parent in the tree.
    const branch = topics.get(kid.id).parent === p.id || topics.get(p.id).parent === kid.id;
    if (!branch) {
        const from = x + dir * 3;
        const to = end - dir * 3;
        const startY = y + Math.max(-18, Math.min(18, kid.y / 12));
        if (dir < 0) {
            // Put each incoming arrowhead near its source, before the lines converge.
            return `<path d="M${to} ${kid.y} h25 C${to+65} ${kid.y} ${from-55} ${startY} ${from} ${startY}"
                fill="none" stroke="#7655d8" stroke-width="2" stroke-dasharray="5 5"
                stroke-linecap="round" marker-mid="url(#idea-tip)"/>`;
        }
        return dashed(`M${from} ${startY} C${x+delta} ${startY} ${end-delta} ${kid.y} ${to} ${kid.y}`);
    }
    return `<path d="M${x} ${y} C${x+delta} ${y} ${end-delta} ${kid.y} ${end} ${kid.y}"
        fill="none" stroke="${tone}" opacity="${thick ? .75 : .56}" stroke-width="${thick ? 2.5 : 1.8}"/>
        <circle cx="${end}" cy="${kid.y}" r="${thick ? 4 : 3.2}" fill="${tone}"/>`;
}

function draw() {
    positions.clear();
    $("#nodes").replaceChildren();
    focused = !narrow() && selected !== null;
    $("#map").classList.toggle("focused", focused);
    $("#overview").hidden = !focused;
    $("#choose").hidden = $("#expand").hidden = focused;
    menu(false);
    const root = node(focused ? selected : "root", 0);
    if (focused) {
        const {parent, children, incoming, outgoing} = neighbours(topics.get(selected));
        for (const [id, label] of [...parent, ...incoming]) root.kids.push(node(id, -1, label));
        for (const [id, label] of [...children, ...outgoing]) root.kids.push(node(id, 1, label));
    }
    highlightRole();
    if (narrow()) {
        drawVertical();
        return;
    }
    $("#world").style.height = "";
    canvas.scrollTop = canvas.scrollLeft = 0;
    measure(root);
    const sides = [-1, 1].map(side => root.kids.filter(child => child.side === side));
    const heights = sides.map(items => items.reduce((sum, p) => sum + p.space, 0));
    const total = Math.max(...heights) + (focused ? 0 : section === "root" ? 3 * 16 : 0);
    sides.forEach((items, i) => {
        const gap = !focused && items.length > 1 ? Math.min(32, (total - heights[i]) / (items.length - 1)) : 0;
        let y = -(heights[i] + gap * (items.length - 1)) / 2;
        for (const p of items) {
            place(p, p.side * (root.w / 2 + 114 + p.w / 2), y + p.space / 2);
            y += p.space + gap;
        }
    });
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    let edges = "";
    for (const p of positions.values()) {
        const x = p.x - p.w / 2, y = p.y - p.h / 2;
        p.el.style.transform = `translate(${x}px,${y}px)`;
        x1 = Math.min(x1, x - 12);
        x2 = Math.max(x2, x + p.w + 12);
        y1 = Math.min(y1, y);
        y2 = Math.max(y2, y + p.h);
        for (const kid of p.kids) edges += edge(p, kid);
    }
    bounds = { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 };
    $("#edges").innerHTML = arrowHead + edges + interblockEdges();
    markSelected();
    minimap(edges);
    sectionMenu();
}

// Keep text at reading size on a phone: scroll a tree instead of shrinking the canvas.
function drawVertical() {
    let top = 14;
    let edges = "";
    for (const p of positions.values()) {
        const depth = trail(p.id).length - 1;
        const x = 12 + depth * 18;
        p.el.classList.remove("left");
        p.el.style.transform = `translate(${x}px,${top}px)`;
        p.x = x;
        p.y = top + p.el.offsetHeight / 2;
        top += p.el.offsetHeight + 12;
        if (depth) {
            const parent = positions.get(topics.get(p.id).parent);
            const line = `M${x-11} ${parent.y} V${p.y-9} Q${x-11} ${p.y} ${x-1} ${p.y}`;
            edges += `<path d="${line}" stroke="${color(p.id)}" opacity=".65" stroke-width="1.5" fill="none"/>`;
        }
    }
    $("#edges").innerHTML = arrowHead + edges + interblockEdges();
    $("#world").style.height = (top + 20) + "px";
    markSelected();
    sectionMenu();
}

function minimap(edges) {
    const { x1, y1, w, h } = bounds;
    const boxes = Array.from(positions.values(), p =>
        `<rect x="${p.x-p.w/2}" y="${p.y-p.h/2}" width="${p.w}" height="${p.h}" rx="14"
            fill="${p.id === "root" ? "#36364a" : color(p.id)}" opacity="${p.id === "root" ? 1 : .72}"/>`);
    $("#mini").innerHTML = `<svg viewBox="${x1-110} ${y1-85} ${w+220} ${h+170}" aria-hidden="true">
        ${edges}${boxes.join("")}<rect id="screen" fill="#6248ef" fill-opacity=".06" stroke="#8471db"
        stroke-width="1" vector-effect="non-scaling-stroke" rx="14"/></svg>`;
}
function move(x, y, k = viewport.k) {
    if (narrow()) return;
    viewport = { x, y, k };
    $("#world").style.transform = `translate(${x}px,${y}px) scale(${k})`;
    const step = k * (k < .6 ? 36 : 20);
    canvas.style.backgroundSize = `${step}px ${step}px`;
    canvas.style.backgroundPosition = `${x}px ${y}px`;
    $("#percent").textContent = Math.round(k * 100) + "%";
    const view = $("#screen");
    view.setAttribute("x", -x / k);
    view.setAttribute("y", -y / k);
    view.setAttribute("width", canvas.clientWidth / k);
    view.setAttribute("height", canvas.clientHeight / k);
}
function fit() {
    if (narrow()) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const { x1, x2, y1, y2 } = bounds;
    // At overview scale the left side must clear the toolbars in both corners.
    const left = Array.from(positions.values()).filter(p => p.side < 0);
    const leftHeight = Math.max(1, ...left.map(p => Math.abs(p.y) * 2 + p.h));
    const k = Math.max(.1, Math.min(1.25, (w - 64) / bounds.w, (h - 66) / bounds.h, (h - 164) / leftHeight));
    $("#mini").hidden = Array.from(positions.values()).some(p =>
        (w + k * (2 * p.x + p.w - x1 - x2)) / 2 > w - 190 &&
        (h + k * (2 * p.y + p.h - y1 - y2)) / 2 > h - 132);
    move((w - k * (x1 + x2)) / 2, (h - k * (y1 + y2)) / 2, k);
}
function zoom(scale, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
    $("#mini").hidden = false;
    const { x, y, k } = viewport;
    const next = Math.min(2.6, Math.max(.12, scale));
    move(cx - (cx - x) * next / k, cy - (cy - y) * next / k, next);
}
function focusBranch(id, minZoom = .8) {
    if (focused) return fit();
    const p = positions.get(id);
    if (!p) return;
    if (narrow()) {
        canvas.scrollTop = Math.max(0, p.y - canvas.clientHeight / 3);
        return;
    }
    const k = Math.max(viewport.k, minZoom);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const kids = p.kids.length && w > 420 ? p.side * 100 : 0;
    const margin = 52;
    const shift = (size, target, lo, hi) => Math.min(margin - lo*k, Math.max(size-margin-hi*k, size/2-target*k));
    move(shift(w, p.x + kids, bounds.x1, bounds.x2), shift(h, p.y, bounds.y1, bounds.y2), k);
}
function markSelected() {
    for (const p of positions.values()) {
        const button = p.el.querySelector(".card");
        if (pair) button.setAttribute("aria-pressed", pair.includes(p.id));
        if (p.id === selected) button.setAttribute("aria-current", "true");
        else button.removeAttribute("aria-current");
    }
}
$("#out").onclick = () => zoom(viewport.k / 1.2);
$("#in").onclick = () => zoom(viewport.k * 1.2);
$("#fit").onclick = fit;
$("#percent").onclick = () => zoom(1);
$("#mini").onclick = e => {
    if (!e.detail) return fit();
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform($("#mini svg").getScreenCTM().inverse());
    move(canvas.clientWidth / 2 - point.x * viewport.k, canvas.clientHeight / 2 - point.y * viewport.k);
};
canvas.addEventListener("wheel", e => {
    if (narrow()) return;
    e.preventDefault();
    const box = canvas.getBoundingClientRect();
    const factor = e.deltaMode === 1 ? 30 : e.ctrlKey ? 6 : 1;
    zoom(viewport.k * Math.exp(-e.deltaY * .0018 * factor), e.clientX - box.x, e.clientY - box.y);
}, { passive: false });

// Drag or pinch, preserving the point under the gesture's centre.
const pointers = new Map();
let dragged = false;
function gesture() {
    const [a, b = a] = pointers.values();
    return { x: (a.x+b.x)/2, y: (a.y+b.y)/2, d: Math.hypot(a.x-b.x, a.y-b.y) };
}
canvas.onpointerdown = e => {
    if (narrow()) return;
    if (e.button !== 0 || pointers.size >= 2) return;
    if (!pointers.size) dragged = false;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.target.closest("button") || canvas).setPointerCapture(e.pointerId);
};
canvas.onpointermove = e => {
    if (!pointers.has(e.pointerId)) return;
    const before = gesture();
    if (!dragged && pointers.size === 1 && Math.hypot(e.clientX-before.x, e.clientY-before.y) < 4) return;
    dragged = true;
    canvas.classList.add("moving");
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = gesture();
    if (before.d) {
        const box = canvas.getBoundingClientRect();
        zoom(viewport.k * after.d / before.d, before.x - box.x, before.y - box.y);
    }
    move(viewport.x + after.x - before.x, viewport.y + after.y - before.y);
};
canvas.onpointerup = canvas.onpointercancel = e => {
    pointers.delete(e.pointerId);
    if (!pointers.size) canvas.classList.remove("moving");
};
canvas.addEventListener("click", e => {
    if (dragged && e.detail) e.stopPropagation();
    else if (selected && !e.target.closest("button")) closeTopic();
}, true);
function sectionMenu() {
    const all = section === "root";
    $("#choose span").textContent = all ? "Все разделы" : topics.get(section).name;
    $("#sections").innerHTML = ["root", ...groupIds].map(id =>
        `<button data-section="${id}" aria-pressed="${section === id}"><span style="color:${color(id)}">
        ${icon(topics.get(id).icon)}</span>${id === "root" ? "Все разделы" : topics.get(id).name}</button>`).join("");
    const full = fullyOpen();
    const toggle = $("#expand");
    toggle.title = full ? "Вернуть обзор" : "Раскрыть все ветки";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.innerHTML = icon(full ? "collapse" : "expand");
}
const branches = () => Array.from(topics.values()).filter(t => t.children.length && t.parent &&
    (section === "root" || group(t.id) === section)).map(t => t.id);
const fullyOpen = () => branches().every(id => expanded.has(id));
function menu(open) {
    $("#sections").hidden = !open;
    $("#choose").setAttribute("aria-expanded", open);
}
$("#choose").onclick = () => menu($("#sections").hidden);
$("#expand").onclick = () => {
    expanded = fullyOpen() ? initial() : new Set(branches());
    draw();
    fit();
};
document.addEventListener("pointerdown", e => {
    if (!e.target.closest(".filters")) menu(false);
});

function diagram(item) {
    return `<figure>${item.rows.map(([label, cells]) => {
        const bits = cells.trim().split(/ +/).map(cell => {
            const type = cell.startsWith("*") ? "hot" : cell.startsWith("~") ? "skip" : "";
            return `<b class="${type}">${cell.replace(/^[*~]/,"").replaceAll("_", " ")}</b>`;
        });
        return `<div class="strip"><span>${label}</span><div>${bits.join("")}</div></div>`;
    }).join("")}</figure>`;
}
function citation(id, links = false) {
    const [title, author, url, kind = "Статья"] = sources[id];
    const tags = links ? Array.from(topics.values()).filter(t => t.refs.includes(id)).map(t => tag(t.id)).join("") : "";
    return `<article class="citation"><a href="${url}" target="_blank" rel="noopener noreferrer">
        <small>${kind} · ${author}</small><strong>${title}</strong>${icon("up", 16)}</a>
        ${links ? `<div class="row">${tags}</div>` : ""}</article>`;
}
function saveButton(item) {
    const active = saved.has(item.id);
    const title = active ? "Убрать из закладок" : "В закладки";
    return `<button data-save="${item.id}" class="btn" aria-label="${title}" title="${title}" aria-pressed="${active}">${icon("save", 20)}</button>`;
}
function related(item) {
    const {parent, children, incoming, outgoing} = neighbours(item);
    function list(title, links, reverse) {
        if (!links.length) return "";
        return `<h3>${title}</h3><div class="relations">${links.map(([id, label]) =>
            `<button data-go="${id}" style="--tone:${color(id)}">
                ${icon(topics.get(id).icon, 18)}
                <span>${topics.get(id).name}<small>${label}</small></span>
                ${icon((reverse ?? id === item.parent) ? "back" : "arrow", 17)}
            </button>`).join("")}</div>`;
    }
    return list("По ветке", [...parent, ...children]) +
        list("Из каких идей складывается", incoming, true) +
        list("Где применяется", outgoing, false);
}

function details(item) {
    const path = trail(item.id).slice(0, -1);
    panel.style.setProperty("--tone", color(item.id));
    panel.className = "colored";
    panel.innerHTML = `<div class="actions">
        <button class="btn" data-dismiss title="Закрыть" aria-label="Закрыть">${icon("x", 21)}</button>
        <a class="compare-link" href="#compare/${item.id}">${icon("compare", 16)} Сравнить</a>
        ${saveButton(item)}
    </div>
    <div class="content">
        <div class="crumbs">${path.map(t => `<button data-go="${t.id}">${t.name}</button>`).join("<span> / </span>")}</div>
        <h1>${icon(item.icon, 28)}${item.name}${item.id === "interblock" ? custom : ""}</h1>
        ${badges(item, true)}
        <p>${item.intro}</p>
        ${diagram(item)}
        <p>${item.note}</p>
        ${related(item)}
        <h3>${item.id === "interblock" ? "Предложение для ClickBench" : "Что почитать"}</h3>
        ${item.refs.map(id => citation(id)).join("")}
    </div>`;
    panel.scrollTop = 0;
}
function toggleSaved(button) {
    const id = button.dataset.save;
    if (saved.has(id)) saved.delete(id);
    else saved.add(id);
    try { localStorage.setItem("atlas.saved", JSON.stringify([...saved])); }
    catch {
        $("#notice").textContent = "Нет доступа к хранилищу. Закладки сохранятся до перезагрузки.";
        setTimeout(() => $("#notice").textContent = "", 4000);
    }
    button.outerHTML = saveButton(topics.get(id));
    if (page === "saved") collection();
    else if (page === "map") { draw(); move(viewport.x, viewport.y); }
}

let libraryFilter = "root";
function collection() {
    const bookmarks = page === "saved";
    const rows = [...saved].reverse().map(id => {
        const t = topics.get(id);
        return `<article class="row bookmark colored" style="--tone:${color(id)}">
            <button data-go="${id}">${icon(t.icon, 22)}${t.name}</button>${saveButton(t)}</article>`;
    });
    const filtered = index.filter(([id]) => libraryFilter === "root" ||
        Array.from(topics.values()).some(t => group(t.id) === libraryFilter && t.refs.includes(id)));
    $("#collection").innerHTML = `<div class="shelf">
        <h1>${bookmarks ? "Закладки" : "Библиотека"} <span>${bookmarks ? rows.length : filtered.length}</span></h1>
        ${bookmarks ? rows.join("") || `<p>Здесь появятся темы, которые вы сохраните кнопкой закладки в карточке.</p>
            <a class="primary" href="#map">К карте ${icon("arrow")}</a>` :
        `<div class="row categories">${["root", ...groupIds].map(id =>
            `<button data-filter="${id}" aria-pressed="${libraryFilter === id}">${id === "root" ? "Все разделы" : topics.get(id).name}</button>`).join("")}</div>
            ${filtered.map(([id]) => citation(id, true)).join("")}`}
    </div>`;
}

function comparisonHash(ids) {
    return ["#compare", ...ids].join("/");
}

function chooseBlock(id, slot) {
    // Choosing the highlighted block again cancels the first selection.
    const next = [...pair];
    if (next.includes(id)) {
        if (next.length === 1) location.hash = "#compare";
        return;
    }
    next[slot] = id;
    location.hash = comparisonHash(next);
}

function selectionBar() {
    const bar = $("#picker");
    const picking = pair && pair.length < 2;
    bar.hidden = !picking;
    $("#map").classList.toggle("picking", !!picking);
    if (!picking) return;
    const first = topics.get(pair[0]);
    bar.innerHTML = `
        ${first ? `<button data-pick="0" class="chosen" aria-label="Заменить ${first.name}">${icon(first.icon, 16)}${first.name}</button>` : ""}
        <button data-pick="${pair.length}" class="prompt">${icon("search", 16)}
            Выберите ${first ? "второй" : "первый"} блок</button>
        <a href="#map" class="btn" aria-label="Отменить сравнение">${icon("x")}</a>`;
}

function originRow({ id, paths }, branch = false) {
    // When comparing an idea with its descendant, there is only one path.
    const routes = paths.filter(path => path.length > 1);
    const split = routes.length === 2;
    const pathLine = path => {
        const label = branch ? "" : uses[path[1]][id];
        const steps = (split ? path.slice(1) : path).map(tag).join(icon("arrow", 15));
        return `<div><div class="steps">${steps}</div>${label ? `<small>${label}</small>` : ""}</div>`;
    };
    return `<div class="shared">${split ? tag(id) : ""}
        <div class="${split ? "two routes" : ""}">${routes.map(pathLine).join("")}</div></div>`;
}

// A common section of the reading tree is not a shared dependency.
function sharedBranch() {
    const paths = pair.map(id => trail(id).map(item => item.id));
    let i = 0;
    while (paths[0][i + 1] && paths[0][i + 1] === paths[1][i + 1]) i++;
    if (!i) return '<p class="empty">На карте нет общих зависимостей.</p>';
    return `<div class="shared-list"><strong>Общая ветка карты · общих зависимостей нет</strong>
        ${originRow({id: paths[0][i], paths: paths.map(path => path.slice(i))}, true)}</div>`;
}

function compareLinks(title, hint, [left, right], origins = null) {
    const b = new Map(right);
    const common = origins ? origins.map(x => x.id) : left.map(([id]) => id).filter(id => b.has(id));
    const unique = [left, right].map((links, i) => links.filter(([id]) => origins
        ? !origins.some(origin => origin.paths[i].at(-2) === id)
        : !common.includes(id)));
    const link = ([id, label]) => `<button class="match" data-go="${id}" style="--tone:${color(id)}">
        ${icon(topics.get(id).icon, 17)}<span>${topics.get(id).name}<small>${label}</small></span></button>`;
    const row = (links, i) => `<div class="unique">
        <strong>${origins ? (common.length ? "Другие входы ·" : "Входы ·") : "Только"} ${topics.get(pair[i]).name}</strong>
        ${links.map(link).join("") || '<small>Других связей нет</small>'}
    </div>`;
    const shared = origins ? origins.map(origin => originRow(origin)) : left.filter(([id]) => b.has(id)).map(([id, label]) => {
        const same = label === b.get(id);
        return `<div class="shared">
            ${tag(id)}
            ${same ? `<small>${label}</small>` : `<div class="two"><small>${label}</small><small>${b.get(id)}</small></div>`}
        </div>`;
    });
    return `<section class="comparison-group">
        <h2>${title}<span>${hint}</span></h2>
        ${common.length ? `<div class="shared-list"><strong>${origins ? "Общая основа" : "Общие"} · ${common.length}</strong>${shared.join("")}</div>` : ""}
        ${origins && !common.length ? sharedBranch() : ""}
        ${!origins && !left.length && !right.length ? '<p class="empty">У обоих блоков нет выходов на карте.</p>' : ""}
        ${unique.some(list => list.length) ? `<div class="two">${unique.map(row).join("")}</div>` : ""}
    </section>`;
}

function comparison() {
    const items = pair.map(id => topics.get(id));
    const links = pair.map(connections);
    $("#collection").innerHTML = `<div class="shelf comparison">
        <div class="compare-heading"><h1>Сравнение блоков</h1>
            <a class="compare-link" href="#compare">${icon("compare", 16)} Новая пара</a></div>
        <p>Идём от блоков вверх до ближайших общих идей. Для каждой показываем кратчайшие пути.</p>
        <div class="two pair">
            ${items.map((item, i) => `<div class="pair-item colored" style="--tone:${color(item.id)}">
                <button data-go="${item.id}">${icon(item.icon, 22)}${item.name}</button>
                <div class="row">${badges(item, true)}
                    <button class="change" data-pick="${i}" aria-label="Заменить ${item.name}">Заменить</button>
                </div>
            </div>`).join("")}
        </div>
        ${compareLinks("Входы", "Ближайшие общие предки и прямые связи", links.map(x => x.incoming), commonOrigins(...pair))}
        ${compareLinks("Выходы", "Где применяется напрямую", links.map(x => x.outgoing))}
        <section class="comparison-group">
            <h2>Примеры</h2>
            <div class="two examples">${items.map(t => `<div class="colored" style="--tone:${color(t.id)}">
                ${tag(t.id)}${diagram(t)}<p>${t.intro}</p>
            </div>`).join("")}</div>
        </section>
    </div>`;
}

function closeTopic() {
    if (selected) location.hash = page;
}
const compareNav = $('[data-page="compare"]');
compareNav.onclick = e => {
    // The active link has the current hash, so clicking it won't fire hashchange.
    if (pair && page === "map" && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        openSearch(pair.length);
    }
};
function route() {
    const id = location.hash.slice(1);
    const previous = selected;
    const wasMap = page === "map";
    const wasPicking = pair !== null && wasMap;
    const [mode, ...ids] = id.split("/");
    pair = mode === "compare" ? [...new Set(ids.filter(key => topics.has(key)))].slice(0, 2) : null;
    selected = topics.has(id) ? id : null;
    page = pair?.length === 2 ? "compare" : ["saved", "library"].includes(id) ? id : "map";
    const picking = pair !== null && page === "map";
    // Keep list selection in the dialog and map selection on the map.
    const showPicker = picking && (!wasPicking || searchBox.open);
    if (!showPicker && searchBox.open) searchBox.close();
    compareNav.href = comparisonHash(selected ? [selected] : picking ? pair : []);
    for (const link of document.querySelectorAll("nav a")) {
        if (link.dataset.page === (pair ? "compare" : page)) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    }
    selectionBar();
    panel.hidden = !selected;
    $("#collection").hidden = page === "map";
    $("#map").hidden = page !== "map";
    if (page !== "map") {
        if (page === "compare") comparison();
        else collection();
        $("#collection").scrollTop = 0;
        return;
    }
    if (selected) {
        if (section !== "root" && selected !== "root" && group(selected) !== section) {
            section = "root";
            expanded = initial();
        }
        for (const t of trail(selected).slice(1, -1)) expanded.add(t.id);
        draw();
        details(topics.get(selected));
        focusBranch(selected, .95);
        panel.querySelector("[data-dismiss]").focus({ preventScroll: true });
    } else {
        if (pair?.length && !positions.has(pair[0])) {
            for (const item of trail(pair[0]).slice(1, -1)) expanded.add(item.id);
        }
        const keepPosition = pair && wasMap && !previous && positions.size;
        draw();
        if (keepPosition) move(viewport.x, viewport.y);
        else fit();
        if (narrow() && previous && wasMap) focusBranch(previous);
        if (previous && wasMap) positions.get(previous)?.el.querySelector(".card").focus({ preventScroll: true });
    }
    if (showPicker) openSearch(pair.length);
}
window.addEventListener("hashchange", route);
window.addEventListener("resize", () => {
    if (page !== "map") return;
    draw();
    if (selected) focusBranch(selected);
    else fit();
});

function handleClick(e) {
    const button = e.target.closest("button");
    if (!button) return;
    const data = button.dataset;
    if ("close" in data || data.go) button.closest("dialog")?.close();
    if ("pick" in data) openSearch(Number(data.pick));
    if (data.choice) chooseBlock(data.choice, Number(data.slot));
    if (data.go) {
        if (pair && page === "map") chooseBlock(data.go, pair.length);
        else location.hash = data.go;
    }
    if ("dismiss" in data) closeTopic();
    if (data.save) toggleSaved(button);
    if ("role" in data) {
        role = data.role;
        highlightRole();
    }
    if (data.filter) {
        libraryFilter = data.filter;
        collection();
    }
    if (data.section) {
        menu(false);
        section = data.section;
        expanded = section === "root" ? initial() : new Set(branches());
        closeTopic();
        draw();
        fit();
    }
    if (data.fold) {
        const id = data.fold;
        if (expanded.has(id)) expanded.delete(id);
        else expanded.add(id);
        if (selected && !expanded.has(id) && trail(selected).slice(0,-1).some(t => t.id === id)) closeTopic();
        draw();
        if (viewport.k > 1.35 && !narrow()) focusBranch(id);
        else fit();
        positions.get(id).el.querySelector(".fold").focus({ preventScroll: true });
    }
}
document.addEventListener("click", handleClick);

const searchBox = $("#searchBox");
const query = $("#query");
function normalize(s) {
    return s.toLowerCase().replace(/ё/g,"е").replace(/[^a-zа-я0-9]/g, "");
}
function matches() {
    const q = normalize(query.value);
    const slot = searchBox.dataset.slot;
    const relevant = [];
    for (const t of topics.values()) {
        if (slot !== undefined && pair?.includes(t.id)) continue;
        const scores = [t.name, t.id, ...t.keywords.split(" "), t.keywords, t.intro, t.note];
        const match = scores.findIndex(s => s.toLowerCase().includes(query.value.toLowerCase()) ||
            (q.length > 3 && normalize(s).includes(q)));
        const score = match < 0 ? -1 : match === 0 ? 0 : match >= scores.length - 2 ? 2 : 1;
        if (score !== -1) relevant.push({ t, score });
    }
    const items = relevant.sort((a,b) => a.score - b.score).map(({ t }) =>
        `<button ${slot === undefined ? `data-go="${t.id}"` : `data-choice="${t.id}" data-slot="${slot}"`}
            class="result" style="--tone:${color(t.id)}">${icon(t.icon, 20)}
        <span>${t.name}<small>${trail(t.id).slice(0,-1).map(p => p.name).join(" / ")}</small></span></button>`);
    const papers = slot === undefined && q ? index.filter(([, [title, author]]) => normalize(title+author).includes(q)) : [];
    $("#matches").innerHTML = items.join("") + papers.map(([id]) => citation(id)).join("") ||
        "<p>Ничего не найдено. Попробуйте другое название.</p>";
    $("#matches").scrollTop = 0;
}

query.oninput = matches;
query.onkeydown = e => {
    if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        $("#matches button, #matches a")?.click();
    }
};
function openSearch(slot) {
    const choosing = slot !== undefined;
    const other = choosing && topics.get(pair[1 - slot]);
    const title = other ? `С чем сравнить ${other.name}?` : "Выберите первый блок";
    $(".pick-heading").hidden = !choosing;
    $(".pick-heading button").hidden = page !== "map";
    $("#pickTitle").textContent = choosing ? title : "";
    searchBox.setAttribute("aria-label", choosing ? title : "Поиск");
    if (choosing) searchBox.dataset.slot = slot;
    else delete searchBox.dataset.slot;
    query.placeholder = choosing ? "Найти блок…" : "Тема, статья или автор…";
    query.value = "";
    if (!searchBox.open) searchBox.showModal();
    matches();
    query.focus();
}
$("#find").onclick = () => openSearch(pair && page === "map" ? pair.length : undefined);
$("#help").onclick = () => $("#guide").showModal();
for (const modal of document.querySelectorAll("dialog")) {
    modal.onclick = e => {
        if (e.target !== modal) return;
        const r = modal.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close();
    };
}
document.addEventListener("keydown", e => {
    if ($("dialog[open]")) return;
    if (e.key === "Escape") {
        if (!$("#sections").hidden) menu(false);
        else if (pair) location.hash = "map";
        else closeTopic();
    }
    if (e.key === "/" || ((e.metaKey || e.ctrlKey) && e.code === "KeyK")) {
        e.preventDefault();
        $("#find").click();
    }
});
route();
