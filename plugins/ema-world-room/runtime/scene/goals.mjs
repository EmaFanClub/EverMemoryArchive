import { laundryMarks } from "./laundry-model.mjs";
import { plantMarks } from "./plant-layout.mjs";
import { vanity } from "./groom-plan.mjs";
import { footstool, sinkX } from "./stool.mjs";
// Distinct end marks, not teleport positions. Reserve the deeper spot first when
// entering a cul-de-sac, then let the trailing actor take the nearer one.
const walks = {
  ...plantMarks,
  ...laundryMarks,
  ClimatePanel: {
    internal: true,
    label: "空调面板",
    p: [
      [2.535, 4.006],
      [2.535, 4.006],
    ],
  },
  ClimateClear: {
    internal: true,
    label: "让开面板",
    p: [
      [3.027, 4.27],
      [3.15, 3.59],
    ],
  },
  BookRow: {
    label: "书架中段",
    library: true,
    p: [
      [0.574, 3.196],
      [0.574, 3.196],
    ],
  },
  BookRowLeft: {
    label: "书架左侧",
    library: true,
    p: [
      [0.574, 3.386],
      [0.574, 3.386],
    ],
  },
  BookRowRight: {
    label: "书架右侧",
    library: true,
    p: [
      [0.574, 3.066],
      [0.574, 3.066],
    ],
  },
  BookPile: {
    label: "横叠书",
    library: true,
    p: [
      [0.582, 3.547],
      [0.582, 3.547],
    ],
  },
  BookBox: {
    label: "收纳盒",
    library: true,
    p: [
      [0.771, 3.547],
      [0.771, 3.547],
    ],
  },
  BookTray: {
    label: "取书托",
    library: true,
    p: [
      [0.818, 3.254],
      [0.818, 3.254],
    ],
  },
  SofaBook: { label:"沙发边的书", library:true, p:[[1.919,2.06],[1.919,2.06]] },
  TeaBooks: {
    label: "茶几旁",
    library: true,
    p: [
      [1.925, 2.214],
      [1.925, 2.214],
    ],
  },
  BookNight: {
    label: "床头柜旁",
    library: true,
    p: [
      [3.604, 3.785],
      [3.604, 3.785],
    ],
  },
  CoffeeTable: { label:"茶几咖啡", internal:true, p:[[1.023,1.76],[1.023,1.76]] },
  CoffeeDesk: { label:"书桌咖啡", internal:true, p:[[3.55,.93],[3.55,.93]] },
  DishWindow: {
    label: "窗边餐托",
    internal: true,
    p: [
      [1.919, 1.421],
      [1.919, 1.421],
    ],
  },
  DishAisle: {
    label: "过道餐托",
    internal: true,
    p: [
      [1.919, 2.702],
      [1.919, 2.702],
    ],
  },
  DishSink: {
    label: "厨房水槽",
    internal: true,
    p: [
      [sinkX, footstool.approach],
      [sinkX, footstool.approach],
    ],
  },
  MealBench: {
    label: "厨房脚凳前",
    p: [
      [footstool.x, footstool.approach],
      [footstool.x, footstool.approach],
    ],
    internal: true,
  },
  TeaTap: {
    label: "接水放壶",
    p: [
      [3.397, 5.842],
      [3.397, 5.842],
    ],
    internal: true,
  },
  TeaBench: {
    label: "泡茶",
    p: [
      [3.558, 5.842],
      [3.558, 5.842],
    ],
    internal: true,
  },
  TeaWindow: {
    label: "窗边递茶",
    p: [
      [1.935, 1.604],
      [1.935, 1.604],
    ],
    internal: true,
  },
  TeaAisle: {
    label: "过道递茶",
    p: [
      [1.935, 2.524],
      [1.935, 2.524],
    ],
    internal: true,
  },
  Fridge: {
    label: "冰箱",
    p: [
      [2.601, 5.958],
      [3.023, 5.958],
    ],
  },
  Water: {
    label: "厨房饮水处",
    p: [
      [3.35, 5.84],
      [3.35, 5.84],
    ],
  },
  Nightstand: {
    label: "床头柜",
    p: [
      [3.754, 3.777],
      [3.754, 3.777],
    ],
  },
  Pass: {
    label: "床边递水",
    p: [
      [3.586, 3.298],
      [3.586, 2.778],
    ],
  },
  // Independent showers: keep the 42 cm entrance free in either order.
  Rinse: {
    label: "冲澡处",
    p: [
      [0.293, 6.418],
      [0.768, 6.489],
    ],
  },
  Shower: {
    label: "淋浴间",
    p: [
      [0.368, 6.454],
      [0.731, 5.993],
      [0.336, 6.006],
      [0.741, 6.553],
    ],
  },
  Vanity: {
    label: "洗漱位",
    p: [
      [vanity.x, vanity.z],
      [vanity.x, vanity.z],
    ],
  },
  VanityExit: {
    label: "洗手台外侧",
    p: [
      [1.45, 4.76],
      [1.48, 5.27],
    ],
  },
  Bath: {
    label: "洗手台",
    p: [
      [0.742, 4.944],
      [1.323, 5.129],
      [1.75, 5.04],
    ],
  },
  Balcony: {
    label: "阳台",
    p: [
      [6.72, 2.91],
      [6.65, 2.22],
      [6.38, 1.57],
    ],
  },
  BedExit: {
    label: "床边",
    p: [
      [5.208, 2.044],
      [3.757, 3.71],
      [4.778, 2.1],
    ],
  },
  Bed: {
    // Independent slots on the same walkable support as the seat sockets.
    approach: "bed",
    label: "床上",
    p: [
      [4.992, 3.387],
      [4.348, 3.166],
      [4.737, 2.69],
    ],
  },
  Entry: {
    label: "玄关",
    p: [
      [4.826, 6.512],
      [4.952, 5.812],
      [4.29, 5.573],
    ],
  },
  Lounge: {
    label: "客厅",
    p: [
      [0.924, 2.957],
      [1.564, 3.215],
      [2.05, 3.378],
    ],
  },
};
const WALK_KEYS = ["my", "her", "together"];

export { walks, WALK_KEYS };
