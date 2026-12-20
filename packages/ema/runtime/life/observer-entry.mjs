// Bundled on the developer host. Installed on the resident host so private
// material never has to leave its authorised space just to open an inspector.
import {readFileSync} from "node:fs";
import {catalogReader,observeTrajectory} from "../../src/cognition/trajectory-observer.ts";
import {hd0Catalog} from "../../src/worlds/hd0-actions.ts";

// These are display concepts, not triggers. A body reference to a concept
// never authorises it and only an existing authored wish is eligible for gaps.
const hints=[
  ["图书阅读","read","看书","小说","读书","书页","阅读"],
  ["音乐欣赏","music","唱片","听歌","钢琴","音乐","旋律"],
  ["饮茶","brew","泡茶","茶香","红茶","花茶"],
  ["园艺","water_living","浇花","绿植","盆栽","浇水"],
  ["绘画创作","draw","插画","画画","水彩","素描"],
  ["文字创作","write","写诗","写信","写作","创作"],
  ["影像创作","photograph","摄影","拍照","拍一张"],
  ["烘焙","bake","烘焙","烤面包","烤蛋糕"],
  ["户外活动","fly_kite","风筝"],
  ["天文观测","stargaze","观星","星空","星座"],
  ["散步","walk_outside","散步","逛公园"],
  ["游戏体验","game","游戏","手柄"],
  ["雨天","", "下雨","雨声","雨天"],
  ["手作","craft","折纸","手工","编织"],
  ["相拥","hug","抱抱","拥抱","抱住"],
];
const dictionary=hints.map(([label,capability,...aliases])=>({label,capability,aliases}));
for(const d of hd0Catalog){
  if(!dictionary.some(w=>w.capability===d.id)&&/^\p{L}{2,8}$/u.test(d.label))
    dictionary.push({label:d.label,aliases:[d.label],capability:d.id});
}
const req=JSON.parse(readFileSync(0,"utf8"));
const scope={actor:req.actor,space:"studio:chat"};
const findings=await observeTrajectory(scope,req.material,catalogReader(dictionary),req.now);
process.stdout.write(JSON.stringify(findings));
