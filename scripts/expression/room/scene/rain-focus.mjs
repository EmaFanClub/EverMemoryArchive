// HD0 owns the spatial picks and the actions. Neither the shell nor its input
// devices can invent a command, move the resident or send a Studio message.
import { Raycaster, Vector3 } from "three";
import { stationAt, paneAt } from "./rain-stations.ts";
import { dispatchOrbit } from "./rain-orbit.mjs";
export { expandRain } from "./rain-orbit.mjs";
import { roomFaces } from "./rain-surface.mjs";
import { rainOptions, fingerprint } from "./rain-policy.ts";
import { visitorHits, revealCompass } from "./compass.mjs";
import { nearestTarget } from "./action-map.mjs";
import { inspect } from "./object-bar.mjs";
import { pickShelf } from "./library-bar.mjs";
import { pickHome } from "./home-bar.mjs";
import { pickDeck, fireRecord } from "./vinyl-bar.mjs";
import { objectSnapshot } from "./objects.mjs";
import { vinylSnapshot, primaryAction } from "./vinyl.mjs";
import { sofaLocked } from "./sofa.mjs";
import { editions } from "./editions.mjs";
import { placeDOM } from "./place-bar.mjs";
import { tripCommands } from "./places.mjs";
import { carriedItem, fixtureItem } from "./item-surfaces.mjs";
import { remoteState } from "./remote.mjs";

const named = (key) => globalThis[Symbol.for("HD0." + key)];
const paper = new WeakMap();
const centre = new Vector3(3.55, .62, -3.425);
const stageProps = new Set(["HD0.tea.service","HD0.meal.kitchen","HD0.daily","HD0.drapery",
  "HD0.vanity","HD0.drinkingTap","HD0.memo.0","HD0.memo.1","HD0.paper","HD0.shelves",
  "HD0.sofa","HD0.cup","HD0.hand.phone","HD0.hand.coffee.desk","HD0.hand.coffee.table"]);
function bookMesh(stage, j) {
  if (!stage) return;
  if (!paper.has(stage)) paper.set(stage, []);
  const books = paper.get(stage);
  return (books[j] ??= stage.getObjectByName("personal.book." + j));
}
function ancestor(object, test) {
  for (let o = object; o; o = o.parent) if (test(o)) return o;
}
function solid({ object, face }, cup) {
  if (!object.isMesh || ancestor(object, (o) => !o.visible)) return false;
  const mat = Array.isArray(object.material) ? object.material[face.materialIndex] : object.material;
  return mat?.visible !== false && (!mat?.transparent || mat.opacity>0 &&
    !!ancestor(object, o=>o===cup || o.name==="HD0.cup" || o.name?.startsWith("HD0.hand.")));
}
function pick(s, { cam, stage, actors=[], x, y, w, h, world = named("objects.scene") }) {
  if (!cam || !world?.room || !w || !h || !Number.isFinite(x + y)) return;
  const ray = new Raycaster();
  ray.setFromCamera({ x: (x * 2) / w - 1, y: 1 - (y * 2) / h }, cam);
  // The overview lens is outside the apartment. A six-metre eye range
  // misses even the nearest prop. Clip at the same *planes* as the renderer
  // (not a sphere at camera.near), then bound the cast to HD0, not the city.
  const axial = ray.ray.direction.dot(cam.getWorldDirection(new Vector3()));
  if (!(axial>0)) return;
  ray.near = cam.near / axial;
  ray.far = Math.min(cam.far / axial,ray.ray.origin.distanceTo(centre)+6);
  ray.layers.mask = cam.layers.mask;
  const hands = s.activities?.actors;
  const roots = [
    world.library,
    world.deck,
    world.sofa,
    world.cup,
    ...(stage?.children ?? []).filter(o=>stageProps.has(o.name)),
    named("plants.mesh"),
    named("laundry.mesh"),
    named("climate.mesh"),
  ];
  for (const j of [0, 1]) if (hands?.[j]?.book) roots.push(bookMesh(stage, j));
  // One shared solid hit (including occluders) for all surface handlers.
  const hits = roomFaces(ray, world.room, []);
  const front = ray.intersectObjects([...new Set(roots.filter(Boolean))], true, hits)
    .find(hit=>solid(hit,world.cup)) ?? null;
  // Actor hit spheres are approximate (notably hands at the torso). An
  // actual held surface takes priority over the proxy, never over a wall.
  const prop = front && carriedItem(front.object);
  const held = prop && ["dish","remote","phone","coffee","pillow","myBook"].includes(prop.kind) ||
    front && ancestor(front.object, o=>o===world.cup || o.name?.startsWith("personal.book."));
  const who = nearestTarget(visitorHits(ray, actors), held ? front.distance - .09 : front?.distance);
  if (who) return { kind: who === "fish" ? "resident" : "me" };
  if (prop) return prop;
  if (front) {
    if (ancestor(front.object, (o) => o === world.room)) {
      const item = fixtureItem(front);
      if (item) return item;
    }
    if (ancestor(front.object, (o) => o.name === "HD0.tea.service")) return { kind: "teaware" };
    if (front.object.name === "HD0.drapery") return { kind: "window" };
    for (const j of [0, 1]) {
      const held = hands?.[j]?.book;
      if (!held) continue;
      const mesh = bookMesh(stage, j);
      if (!mesh || !ancestor(front.object, (o) => o === mesh)) continue;
      if (!j) return { kind: "myBook" };
      const entry = editions[held.id];
      return {
        kind: "book",
        key: held.id ?? -1,
        title: held.title || entry?.title || "手里的书",
        author: entry?.author ?? "",
      };
    }
    if (ancestor(front.object, (o) => o === world.cup || o.name==="HD0.cup")) return { kind: "cup" };
  }
  const args = [cam, world, x, y, w, h];
  const house = pickHome(...args, front);
  if (house === "memo") return { kind: "fridge" };
  if (house) return { kind: /^(memo|laundry:|plant:|climate:)/.test(house) ? "home" : "light", key: house };
  // Legacy library and deck handlers include a furniture-region fallback.
  // A real wall in one of those regions is still a wall, not the front
  // cover of the book behind it. Keep the glass/window test below intact.
  const structural = /^(?:M_)?(?:Concrete|Wall|Plaster|Ceiling)/i.test(front?.object.material?.name);
  const shelf = structural ? null : pickShelf(...args, front);
  if (shelf?.sofa != null) return { kind: "sofa", slot: shelf.sofa };
  if (shelf != null) return { kind: "shelf", key: shelf };
  const deck = !structural && pickDeck(...args, front);
  if (deck) return { kind: "deck", key: deck };
  // Physical room triangles only. No screen regions or through-wall targets.
  // Fixtures such as a plant, a switch or a book always take precedence.
  for (const h of hits) {
    if (front && h.distance >= front.distance) break;
    if (
      h.object.material?.transparent &&
      paneAt(h.point, h.object.material.name ?? "") &&
      !ancestor(h.object, (o) => !o.visible)
    )
      return { kind: "window" };
  }
  // The HD0 north glass has no opaque geometry between the two rails.
  // Intersect that aperture in world metres, not a clickable screen area.
  if (!front && ray.ray.direction.z > 0) {
    const { origin: o, direction: d } = ray.ray,
      t = (-0.05 - o.z) / d.z;
    const x = o.x + t * d.x,
      y = o.y + t * d.y;
    if (t > ray.near && t < ray.far && x > 0.21 && x < 5.4 && y > 0.28 && y < 2.34)
      return { kind: "window" };
  }
  if (front && ancestor(front.object, (o) => o === world.room)) {
    const station = stationAt(front.point, front.object.material?.name ?? "");
    if (station) return { kind: station };
  }
}
function describe(s, hit) {
  const kind = hit.kind;
  const seats = s.places?.roles;
  const mine = s.objects?.owner;
  const cup = kind === "cup" && s.objects ? objectSnapshot(s).actions : [];
  const ctx = {
    seats,
    resting: s.night?.slots?.[0]?.id === "sleep" || s.daily?.id === "sleep",
    reading: !!s.activities?.actors?.[1]?.book,
    together: !!(s.house?.pair || s.house?.readSeat || s.house?.affection),
    local: !!(s.house?.local || s.rehearsal),
    dish: kind === "dish" ? s.house?.dwelling?.plates?.[hit.slot] : undefined,
    holdingPhone: kind==="phone" && s.itemTrip?.hand==="phone",
    remote: kind === "remote" ? remoteState(s).phase : undefined,
    locked:
      (kind === "sofa" || kind === "me") &&
      (!!(s.house?.affection || s.sofa?.pillow || s.places?.active >= 0 || s.night?.slots?.[0]) ||
        sofaLocked(s)),
    drink:
      mine === 0
        ? cup.includes("prop:sip")
          ? "sip"
          : cup.includes("prop:put")
            ? "put"
            : undefined
        : mine === -1 && cup.includes("prop:take:0")
          ? "take"
          : undefined,
    music: kind === "deck" && s.vinyl ? primaryAction(vinylSnapshot(s)) : undefined,
  };
  const opts = rainOptions(hit, ctx);
  const wheel = (kind==="shelf" && Number.isInteger(hit.key) && !!editions[hit.key]) || ![
    "sit",
    "beside",
    "rise",
    "talk",
    "invite",
    "ask",
    "shelf",
    "deck",
    "light",
    "play",
    "listen",
    "pause",
    "deskSeat",
    "bedSeat",
    "balcony",
    "home",
    "memo",
  ].includes(opts.primary);
  return { ...opts, hit, wheel, token: fingerprint(hit, ctx) };
}
export function pointRain(s, query) {
  const hit = query ? pick(s, query) : { kind: "room" };
  return hit && describe(s, hit);
}
export function chooseRain(s, card, trail, id, expected, ports) {
  if (!card?.hit) return false;
  const current = describe(s, card.hit);
  return current.token === card.token && dispatchOrbit(s, current, trail, id, expected, ports, useRain);
}
export function useRain(s, card, id, ports) {
  if (!card) return false;
  const { hit } = card,
    fresh = describe(s, hit);
  if (card.token !== fresh.token || !fresh.choices.some((a) => a.id === id)) return false;
  switch (id) {
    case "sit":
    case "beside":
      ports.perform("mySofa" + hit.slot);
      break;
    case "deskSeat":
      ports.perform("myDeskSeat");
      break;
    case "bedSeat":
      ports.perform("myBedSeat");
      break;
    case "memo":
      inspect("home", "memo");
      break;
    case "balcony":
      ports.perform("myBalcony");
      break;
    case "rise":
      ports.perform("walkOut");
      break;
    case "talk":
      ports.compose();
      break;
    case "invite":
      ports.compose("我可以和你一起看吗？");
      break;
    case "ask":
      ports.compose("读到哪儿了？");
      break;
    case "stop":
      ports.stop();
      break;
    case "memory":
      ports.history();
      break;
    case "quiet":
      ports.quiet();
      break;
    case "menu":
      ports.menu();
      break;
    case "more":
      revealCompass("pair");
      break;
    case "things":
      revealCompass("room");
      break;
    case "people":
      revealCompass("fish");
      break;
    case "space":
      revealCompass("space");
      break;
    case "living":
      revealCompass("chores");
      break;
    case "walk":
      placeDOM.showFor(0);
      break;
    case "personal":
    case "book":
      inspect("personal", 0);
      break;
    case "sofa":
    case "pillow":
      inspect("sofa", hit.key);
      break;
    case "shelf":
      inspect("library", hit.key);
      break;
    case "home":
      inspect("home", hit.key);
      break;
    case "lights":
      inspect("home", "lights");
      break;
    case "light":
      tripCommands.push(hit.kind === "lamp" ? "prop:" + hit.key : "home:light:" + hit.key + ":toggle");
      break;
    case "water":
      inspect("nightstand");
      break;
    case "take":
    case "sip":
    case "put":
      tripCommands.push(id === "take" ? "prop:take:0" : "prop:" + id);
      break;
    case "deck":
      inspect("vinyl", hit.key);
      break;
    case "pause":
    case "play":
    case "listen":
      fireRecord(vinylSnapshot(s));
      break;
    default:
      return false;
  }
  return true;
}
