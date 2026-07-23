import {
  DEFAULT_LOCATION_IDS,
  DEFAULT_WORLD_ID,
  type DefaultLocationId,
  type WorldLocation,
} from "./base";

const HOME = DEFAULT_LOCATION_IDS.filter((id) => id.startsWith("home-"));
const NEARBY = DEFAULT_LOCATION_IDS.filter((id) => id.startsWith("nearby-"));
const ALL = [...HOME, ...NEARBY] as readonly DefaultLocationId[];
const DAILY = [
  { days: [1, 2, 3, 4, 5, 6, 7], opens: "00:00", closes: "24:00" },
] as const;

/** Immutable finite location graph used by the default world. */
const LOCATION_CATALOG = [
  {
    id: "home-bedroom",
    name: "Bedroom",
    description: "A quiet private bedroom.",
    tags: ["home", "quiet", "rest"],
    availableActivityTypes: ["sleep", "rest", "read", "write"],
    weatherExposure: "indoor",
    reachableLocationIds: HOME,
    private: true,
    openHours: DAILY,
  },
  {
    id: "home-living-room",
    name: "Living room",
    description: "A comfortable shared room for relaxing and hobbies.",
    tags: ["home", "relax"],
    availableActivityTypes: ["rest", "read", "draw", "listen", "chat"],
    weatherExposure: "indoor",
    reachableLocationIds: ALL,
    private: true,
    openHours: DAILY,
  },
  {
    id: "home-kitchen",
    name: "Kitchen",
    description: "A small, well-equipped home kitchen.",
    tags: ["home", "food"],
    availableActivityTypes: ["cook", "bake", "eat", "clean"],
    weatherExposure: "indoor",
    reachableLocationIds: HOME,
    private: true,
    openHours: DAILY,
  },
  {
    id: "home-balcony",
    name: "Balcony",
    description: "A sheltered balcony overlooking the neighborhood.",
    tags: ["home", "plants", "view"],
    availableActivityTypes: ["garden", "rest", "read"],
    weatherExposure: "mixed",
    reachableLocationIds: HOME,
    private: true,
    openHours: DAILY,
  },
  {
    id: "nearby-street",
    name: "Neighborhood street",
    description: "The familiar street connecting home and nearby places.",
    tags: ["nearby", "transit"],
    availableActivityTypes: ["walk", "commute", "shop"],
    weatherExposure: "outdoor",
    reachableLocationIds: ALL,
    private: false,
    openHours: DAILY,
  },
  {
    id: "nearby-park",
    name: "Park",
    description: "A leafy neighborhood park with paths and benches.",
    tags: ["nearby", "nature", "quiet"],
    availableActivityTypes: ["walk", "exercise", "read", "draw", "picnic"],
    weatherExposure: "outdoor",
    reachableLocationIds: NEARBY,
    private: false,
    openHours: [
      { days: [1, 2, 3, 4, 5, 6, 7], opens: "06:00", closes: "22:00" },
    ],
  },
  {
    id: "nearby-cafe",
    name: "Cafe",
    description: "A warm local cafe with a few window seats.",
    tags: ["nearby", "food", "social"],
    availableActivityTypes: ["eat", "drink", "read", "write", "chat"],
    weatherExposure: "indoor",
    reachableLocationIds: NEARBY,
    private: false,
    openHours: [
      { days: [1, 2, 3, 4, 5, 6, 7], opens: "08:00", closes: "21:00" },
    ],
  },
  {
    id: "nearby-florist",
    name: "Flower shop",
    description: "A compact florist whose display changes with the season.",
    tags: ["nearby", "flowers", "shop"],
    availableActivityTypes: ["shop", "browse"],
    weatherExposure: "indoor",
    reachableLocationIds: NEARBY,
    private: false,
    openHours: [{ days: [2, 3, 4, 5, 6, 7], opens: "09:00", closes: "18:00" }],
  },
  {
    id: "nearby-library",
    name: "Library",
    description: "A calm public library with reading and exhibition spaces.",
    tags: ["nearby", "books", "quiet"],
    availableActivityTypes: ["read", "study", "research", "browse"],
    weatherExposure: "indoor",
    reachableLocationIds: NEARBY,
    private: false,
    openHours: [{ days: [2, 3, 4, 5, 6, 7], opens: "09:00", closes: "19:00" }],
  },
] as const;

export const DEFAULT_LOCATIONS = LOCATION_CATALOG.map((location) => ({
  ...location,
  worldId: DEFAULT_WORLD_ID,
})) satisfies readonly WorldLocation<
  DefaultLocationId,
  typeof DEFAULT_WORLD_ID
>[];

const locationMap = new Map(
  DEFAULT_LOCATIONS.map((location) => [location.id, location]),
);

export function isDefaultLocationId(value: string): value is DefaultLocationId {
  return locationMap.has(value as DefaultLocationId);
}

export function getDefaultLocation(
  id: DefaultLocationId,
): (typeof DEFAULT_LOCATIONS)[number] {
  const location = locationMap.get(id);
  if (!location) throw new RangeError(`Unknown default location: ${id}`);
  return location;
}
