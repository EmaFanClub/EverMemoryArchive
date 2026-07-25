import type { HomeObjectEntity, HomeObjectInteraction } from "../db";

export type HomeObjectSeed = Omit<
  HomeObjectEntity,
  "actorId" | "worldId" | "interaction" | "updatedAt"
>;

/** Stable, actor-independent layout. Contents are never inferred from existence. */
export const DEFAULT_HOME_OBJECTS: readonly HomeObjectSeed[] = [
  {
    objectKey: "bedroom-bed",
    locationId: "home-bedroom",
    name: "床",
    kind: "furniture",
    description: "铺着柔软床品的床，床头留有阅读灯。",
    container: false,
  },
  {
    objectKey: "bedroom-wardrobe",
    locationId: "home-bedroom",
    name: "衣柜",
    kind: "wardrobe",
    description: "靠墙的双门衣柜，可以开合和查看收纳。",
    container: true,
  },
  {
    objectKey: "bedroom-nightstand",
    locationId: "home-bedroom",
    name: "床头柜",
    kind: "drawer",
    description: "床边带抽屉的小柜子。",
    container: true,
  },
  {
    objectKey: "bedroom-desk",
    locationId: "home-bedroom",
    name: "书桌",
    kind: "desk",
    description: "临窗书桌，适合阅读、写字和画画。",
    container: true,
  },
  {
    objectKey: "living-sofa",
    locationId: "home-living-room",
    name: "沙发",
    kind: "furniture",
    description: "有靠垫的布艺沙发，旁边是一盏落地灯。",
    container: false,
  },
  {
    objectKey: "living-bookshelf",
    locationId: "home-living-room",
    name: "书架",
    kind: "shelf",
    description: "沿墙摆放的书架，可取放和查看物品。",
    container: true,
  },
  {
    objectKey: "living-coffee-table",
    locationId: "home-living-room",
    name: "茶几",
    kind: "table",
    description: "沙发前的木质茶几，下面有一层置物板。",
    container: true,
  },
  {
    objectKey: "kitchen-fridge",
    locationId: "home-kitchen",
    name: "冰箱",
    kind: "appliance",
    description: "带冷藏与冷冻分区的家用冰箱。",
    container: true,
  },
  {
    objectKey: "kitchen-cupboard",
    locationId: "home-kitchen",
    name: "橱柜",
    kind: "cupboard",
    description: "料理台上下的储物橱柜。",
    container: true,
  },
  {
    objectKey: "kitchen-stove",
    locationId: "home-kitchen",
    name: "灶台",
    kind: "appliance",
    description: "配有抽油烟机的双灶料理台。",
    container: false,
  },
  {
    objectKey: "balcony-plant-shelf",
    locationId: "home-balcony",
    name: "花架",
    kind: "shelf",
    description: "靠栏杆的分层花架，能照料和摆放盆栽。",
    container: true,
  },
  {
    objectKey: "balcony-chair",
    locationId: "home-balcony",
    name: "藤椅",
    kind: "furniture",
    description: "适合晒太阳和看街景的藤椅。",
    container: false,
  },
] as const;

export function createDefaultHomeObjects(
  actorId: number,
  worldId: string,
): HomeObjectEntity[] {
  return DEFAULT_HOME_OBJECTS.map((seed) => ({
    ...seed,
    actorId,
    worldId,
    interaction: seed.container
      ? { position: "closed", contentsKnowledge: "unknown" }
      : { position: "not-applicable", contentsKnowledge: "not-applicable" },
  }));
}

/** Applies only explicit observations; omitted contents remain unknown. */
export function applyHomeObjectInteraction(
  object: HomeObjectEntity,
  patch: HomeObjectInteraction,
  observedAt: number,
): HomeObjectEntity {
  if (
    !object.container &&
    (patch.position === "open" || patch.position === "closed")
  )
    throw new Error(`${object.name} is not an openable container.`);
  return {
    ...object,
    interaction: {
      ...object.interaction,
      ...patch,
      ...(patch.contentsKnowledge === "observed"
        ? { observedContents: [...(patch.observedContents ?? [])] }
        : {}),
      observedAt,
    },
    updatedAt: observedAt,
  };
}
