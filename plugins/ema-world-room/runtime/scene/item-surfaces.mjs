// HD0 batches many unrelated props into one mesh per material. These are
// bounds of real fixture triangles (metres), not extra pick volumes. Match
// BOTH the material and the actual front intersection; never the background.
export function remoteFace(material, x, y, z) {
  return (material === "M_PlasticBlack" || material === "M_PlasticRed" || material === "M_Rubber") &&
    x >= 1.539 && x <= 1.621 && y >= .3739 && y <= .3926 && z >= -2.0552 && z <= -1.8848;
}
export function fixtureItem({point:{x,y,z}, object, face}) {
  const m = (Array.isArray(object.material) ? object.material[face.materialIndex] : object.material)?.name;
  // The bedside books are part of the exported cabinet, not an edition.
  // Moving a real volume onto the pile puts its own mesh in front of these.
  if ((/^M_(?:Book_C|LinenNavy|Paper)$/.test(m) &&
        x>3.52 && x<3.713 && y>.419 && y<.459 && z>-4.335 && z<-4.098) ||
      (/^M_(?:Book_B|Paper)$/.test(m) &&
        x>3.57 && x<3.79 && y>.039 && y<.066 && z>-4.25 && z<-4.09))
    return {kind:"decorBook"};
  if (object.userData.fixture==="Cushion" ||
      m==="M_Linen" && x>3.98 && x<5.42 && y>.5 && y<.72 && z>-4.3 && z<-3.59)
    return {kind:"bedPillow"};
  // During rig mounting the sofa fabrics may still be in their room batch.
  if(x>2.61 && x<2.87 && y>.4 && y<.8){
    if(m==="M_LinenNavy" && z>-1.77 && z<-1.33)return {kind:"pillow",key:0};
    if(m==="M_LinenRust" && z>-2.71 && z<-2.29)return {kind:"pillow",key:1};
  }
  // Lamp circuits split batches into material arrays. Resolve the actual
  // shade/stem, rather than a projected marker blocked by its own shade.
  if (/^M_(?:LampShade|LED|BulbGlow|Steel)$/.test(m) &&
      Math.abs(x-2.75)<.223 && Math.abs(z+.55)<.223 && y>.02 && y<1.56)
    return {kind:"light",key:"floor"};
  if (/^M_(?:LampShade|LED|BulbGlow|Brass)$/.test(m) &&
      y>.96 && y<1.2 && Math.abs(z+4.216)<.095 && (Math.abs(x-4)<.1 || Math.abs(x-5.4)<.1))
    return {kind:"lamp",key:x<4.7?"lamp:0":"lamp:1"};
  if (/^M_(?:PaintWhite|LED|Steel)$/.test(m) &&
      x>3.526 && x<3.707 && y>.719 && y<1.243 && z>-.407 && z<-.158)
    return {kind:"desk"};
  if (remoteFace(m,x,y,z)) return {kind:"remote"};
  if ((m==="M_Aluminium" || m==="M_BlackGlass") &&
      x>3.73 && x<3.83 && y>.419 && y<.43 && z>-4.19 && z<-4.03)
    return {kind:"phone"};
  if (/^M_(?:Coffee|Cork|Stoneware|Ceramic)$/.test(m)) {
    if (x>1.32 && x<1.42 && y>.373 && y<.473 && z>-1.81 && z<-1.686)
      return {kind:"coffee",key:"table"};
    if (x>3.5 && x<3.624 && y>.719 && y<.819 && z>-.61 && z<-.51)
      return {kind:"coffee",key:"desk"};
  }
  if (/^M_(?:PlasticBlack|Steel|Fabric|FabricDark)$/.test(m) &&
      x>4.593 && x<4.807 && y>.832 && y<1.012 && z>-.305 && z<-.175)
    return {kind:"headphones"};
  if (object.userData.fixture==="Keys" || (/^M_(?:PlasticBlack|Rubber|Black)$/.test(m) &&
      x>3.78 && x<3.88 && y>.722 && y<.758 && z>-.61 && z<-.45))
    return {kind:"screen"};
  if (/^M_(?:LinenNavy|Paper|PlasticBlack|Rubber|Steel)$/.test(m) &&
      x>4.56 && x<4.75 && y>.722 && y<.76 && z>-.67 && z<-.43)
    return {kind:"notebook"};
}
export function carriedItem(object) {
  for (let part=object; part; part=part.parent) {
    if (part.userData.sofa!==undefined) return {kind:"pillow",key:part.userData.sofa};
    if (part.userData.shelf!==undefined) return {kind:"shelf",key:part.userData.shelf};
    if (part.name==="HD0.hand.phone") return {kind:"phone"};
    if (part.name==="HD0.hand.coffee.desk") return {kind:"coffee",key:"desk"};
    if (part.name==="HD0.hand.coffee.table") return {kind:"coffee",key:"table"};
    if (part.name==="HD0.paper") return {kind:"myBook"};
    if (part.name==="HD0.drinkingTap") return {kind:"dispenser"};
    if (part.name==="HD0.vanity") return {kind:"basin"};
    if (part.name==="HD0.memo.0" || part.name==="HD0.memo.1") return {kind:"fridge"};
    const plant=/^HD0\.plants\.(shelf|living|desk|balcony)\.(?:leaf|soil)$/.exec(part.name);
    if (plant) return {kind:"home",key:"plant:"+plant[1]};
    if (part.name==="HD0.plants.can")return {kind:"home",key:"plant:balcony"};
    if (part.name==="HD0.tv.remote") return {kind:"remote"};
    if (part.name==="bedside-phone") return {kind:"phone",held:true};
    if (part.name==="daily.tv") return {kind:"television"};
    if (part.name==="daily.desk") return {kind:"screen"};
    const match=/^HD0\.(meal\.(?:bowl|rice|spoon|tray)|wash\.crumb)([01])$/.exec(part.name);
    if (match) return {kind:"dish",slot:Number(match[2])};
    if (part.name==="HD0.meal.kitchen") return {kind:"kitchen"};
  }
}
