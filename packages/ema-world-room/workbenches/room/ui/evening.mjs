// A small, self-contained title plate. Paint once at native pixel resolution;
// no room pack, GPU renderer, clock or network is needed by the menu.
export function paintEvening(canvas) {
  const c = canvas.getContext("2d", {alpha:false});
  if (!c) return;
  const W=512, H=288;
  canvas.width=W;
  canvas.height=H;
  let seed=921;
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const roll=(n)=>Math.floor(random()*n);
  const pick=(a)=>a[roll(a.length)];
  const {sin,cos,round,sqrt,PI}=Math;
  function rect(x,y,w,h,color) {
    c.fillStyle=color;
    c.fillRect(round(x),round(y),round(w),round(h));
  }
  function line(x,y,X,Y,color,width=1) {
    const n=Math.max(Math.ceil(Math.abs(x-X)),Math.ceil(Math.abs(y-Y)),1);
    for(let i=0;i<=n;++i) rect(x+(X-x)*i/n,y+(Y-y)*i/n,width,width,color);
  }
  function oval(x,y,rx,ry,color) {
    for(let i=-ry;i<=ry;i++) {
      const dx=round(rx*sqrt(1-(i/(ry+.25))**2));
      rect(x-dx,y+i,2*dx+1,1,color);
    }
  }
  function poly(color,...points) {
    c.fillStyle=color;c.beginPath();
    for(let i=0;i<points.length;i+=2) c.lineTo(points[i],points[i+1]);
    c.closePath();c.fill();
  }
  function band(y,end,...colors) {
    const g=c.createLinearGradient(0,y,0,end);
    colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));
    rect(0,y,W,end-y,g);
  }
  function glow(x,y,r,color,ratio=1) {
    c.save();c.translate(x,y);c.scale(1,ratio);
    const g=c.createRadialGradient(0,0,0,0,0,r);
    g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+"00");
    rect(-r,-r,r*2,r*2,g);c.restore();
  }
  function gleam(x,y,color) {
    line(x-1,y,x+1,y,color);
    line(x,y-2,x,y+2,color);
    rect(x,y,1,1,"#fffee8");
  }

  // Blue hour over the bay. Group cloud banks into lit edges and flat shade.
  band(0,152,"#141c50","#2e4386","#5368ad","#9983bc","#f2a0a8");
  glow(307,138,114,"#ffc88c9c",.56);
  for(let i=0;i<187;i++) {
    const x=144+roll(360),y=roll(104);
    if(i%34===0) gleam(x,y,"#acc7ef");
    else rect(x,y,1,1,pick(["#aecaff90","#fff5e2cb","#809ad8aa"]));
  }
  glow(354,48,54,"#ffebda32");
  glow(354,48,26,"#ffe8bf52");
  oval(354,48,13,13,"#f9d8b3");
  oval(354,47,13,12,"#fff2cf");
  for(const [x,y,w,h] of [[456,45,57,8],[239,62,62,8],[300,94,56,6],[458,97,92,16],
    [222,109,80,13],[409,111,52,7],[246,119,120,4],[355,123,58,3]]) {
    const warm=y>75;
    for(let i=0;i<18;i++) {
      const t=2*random()-1, dx=round(x+w*t), r=4+roll(w*.42);
      const dy=round(y+sin(t*2)*2-h*(1-t*t)*random());
      oval(dx,dy,r,1+roll(h/3),warm?"#a587b9":"#5664a4");
      rect(dx-r-3,dy+1,r*2+7,1,warm?"#edacb38c":"#9b8bc666");
    }
    for(let i=0;i<13;i++) rect(x+roll(w*2)-w,y+1+roll(5),roll(w/2)+4,1,warm?"#f2abb6a1":"#a297d171");
  }
  for(let i=0;i<24;i++) rect(315+roll(69),61+roll(8),4+roll(25),1,"#8d8ecc65");
  // The mountains sit behind three different depths of windows.
  for(let x=130;x<W;x++) {
    const ridge=round(129+sin(x*.048)*5+sin(x*.19)*2+sin(x*.79)*.5+random()*1.5);
    rect(x,ridge,1,156-ridge,"#7b6c9e");
    const hill=round(138+sin(x*.064+2)*6+sin(x*.29)*1.7+random());
    rect(x,hill,1,156-hill,"#555581");
  }
  const lights=["#ffcf93","#ff9b6d","#9faade","#f9e3ac","#b78091","#627ab7"];
  const shore=158;
  const reflections=[];
  for(let layer=0;layer<3;layer++) {
    for(let x=140;x<W;) {
      const w=3+roll(6+layer*5);
      const y=shore-5-roll(17+10*layer)
        +round(11*cos((x-328)*.057)) + (layer===2 ? 10 : 0);
      const color=pick([["#686495","#5e6392"],["#384678","#454b79"],["#212d57","#272951"]][layer]);
      if (y>=shore) {x+=w;continue;}
      rect(x,y,w,shore-y,color);
      rect(x+w-2,y,2,shore-y,"#24235466");
      rect(x+1,y-2,w/2,2,color);
      if(roll(4)===1)line(x+2,y-6,x+2,y,color);
      for(let v=y+2;v<shore-1;v+=3)
        for(let u=x+1;u<x+w-1;u+=3) {
          if(roll(3)===0)rect(u,v,roll(2)+1,1,pick(lights));
        }
      if (roll(3)===0) rect(x+1,y-3,1,1,"#ff8864");
      if (layer===2) reflections.push([x,pick(lights)]);
      x+=w+roll(3);
    }
  }
  // A narrow illuminated radio mast.
  const tower=391;
  for (const sign of [-1,1]) {
    const dx=tower+sign;
    line(dx,94,tower+sign*3,119,"#e78084",2);
    line(tower+sign*3,120,tower+sign*10,149,"#563961",3);
    line(tower+sign*3,120,tower+sign*10,149,"#fc966a");
    line(tower+sign*6,136,tower-sign*3,121,"#ffad72");
  }
  line(tower,83,tower,108,"#feaa7c");
  rect(tower-4,104,9,3,"#cc646f");
  rect(tower-3,104,7,1,"#ffda90");
  rect(tower-6,118,13,4,"#602e58");
  rect(tower-5,118,11,2,"#ffa368");
  rect(tower-5,118,11,1,"#ffd297");
  glow(tower,83,6,"#ff5a527d");
  rect(tower,82,1,2,"#ffa96b");
  rect(135,shore-6,377,7,"#1a2446");
  for(let x=150;x<W;x+=2+roll(5)) {
    const color=pick(lights);
    rect(x,154,roll(3)+1,1,color);
    if(roll(5)===0) glow(x,154,5,color+"65");
  }
  band(158,212,"#545284","#3c4276","#283763","#192e55");
  for (const [x,color] of reflections) {
    for(let i=0;i<15;i++) {
      const d=roll(41);
      rect(x+roll(6)-3,158+d,1+roll(6),1,color+(d<14?"6b":"34"));
    }
  }
  for(let i=0;i<240;i++) rect(160+roll(340),159+roll(48),roll(10)+1,1,pick(["#1726547b","#8292db44","#4461978c"]));
  for(let i=0;i<57;i++) rect(353+roll(26)-13,159+roll(49),roll(7)+1,1,"#ffce9888");

  // Casement, latch, curtain and the last reflections in the glazing.
  poly("#c1c6fd0f",340,0,368,0,269,200,240,200);
  poly("#ddcffe0d",373,0,380,0,281,200,274,200);
  const ink="#11142b";
  rect(144,0,368,6,ink);
  rect(144,6,368,3,"#262445");
  for(const x of [270,469]) {
    rect(x-2,0,14,210,"#454775");
    rect(x,0,10,210,ink);
    rect(x+9,0,2,210,"#27244b");
    rect(x+11,0,1,210,"#9a7294");
  }
  rect(268,119,7,15,"#10102a");
  rect(269,118,7,1,"#65517a");
  rect(139,199,373,16,ink);
  rect(180,199,332,2,"#6f5878");
  rect(180,205,332,3,"#363153");
  rect(458,0,54,210,"#0d1026");
  // Top leaves hang in from the right.
  function leaf(x,y,a,size,color,edge) {
    const dx=cos(a)*size,dy=sin(a)*size;
    poly(color,x,y,x+dx*.42-dy*.3,y+dy*.42+dx*.3,x+dx,y+dy,x+dx*.46+dy*.29,y+dy*.46-dx*.29);
    line(x,y,x+dx*.74,y+dy*.74,edge);
  }
  for (const [start,n] of [[446,11],[432,6],[407,3],[457,8],[221,6]]) {
    let x=start,y=0;
    for(let i=0;i<n;i++) {
      const dx=x+roll(9)-5;
      line(x,y,dx,y+8,"#141a32",2);
      x=dx;y+=8;
      leaf(x,y,(i%2?2.66:.5)+random()*.6,9+roll(8),pick(["#14213a","#182748","#18233d"]),"#273a5a");
    }
  }
  // Drawn-back linen, with a dark wall behind the title.
  rect(0,0,174,288,"#14172e");
  poly("#272347",120,0,239,0,228,42,198,138,204,172,221,226,95,226);
  poly("#383365",201,0,229,0,215,62,193,138,209,209,186,189,183,134);
  poly("#60507b",229,0,237,0,226,50,198,137,201,167,215,209,206,205,192,135);
  poly("#373261",165,0,185,0,183,95,172,139,187,201,162,205);
  poly("#181a37",134,0,162,0,157,82,166,150,160,216,115,218);
  poly("#1a1733",191,0,201,0,181,137,197,219,161,220,173,151);
  poly("#201a35",143,132,200,137,199,147,142,142);
  line(152,133,198,138,"#957080");
  line(152,140,198,145,"#66445c");
  line(197,141,212,165,"#ac7e7a");
  rect(210,163,5,8,"#705071");
  rect(211,163,1,8,"#dda688");
  for(let i=0;i<19;i++)rect(154+roll(19),roll(131),1,12+roll(23),"#9e8eca0d");
  // A writing desk across the sill.
  band(211,268,"#875065","#67394a","#533143","#352335");
  for(let i=0;i<220;i++) {
    rect(90+roll(420),212+roll(54),2+roll(79),1,pick(["#36213954","#dfa46c28","#ffbc8021"]));
  }
  rect(117,268,395,2,"#925161");
  band(270,288,"#342030","#17172e","#0e1125");
  glow(393,233,178,"#ffae4fc4",.35);
  glow(408,199,111,"#ff956459");

  // Stacked books, loose papers, a potted plant.
  function book(x,y,w,h,color) {
    rect(x-2,y+1,w+3,h+2,"#24192d");
    rect(x,y,w,h,color);
    rect(x+4,y+2,w-5,h-4,"#c48370");
    rect(x+4,y+2,w-5,h-6,"#f0b981");
    rect(x+6,y+4,w-9,1,"#e2a779");
    rect(x,y,w,1,"#ffdda175");
  }
  book(176,228,75,9,"#543556");
  book(182,217,76,10,"#343466");
  book(179,207,70,10,"#984951");
  book(185,200,68,7,"#563d53");
  for(let i=0;i<22;i++) {
    const x=219+roll(36)-18, y=134+roll(44);
    line(219,180,x,y,"#303347");
    const a=(i%2?PI:0)+random()-.5;
    leaf(x,y,a,8+roll(24),pick(["#163450","#22304c","#243e51","#325166"]),i%3?"#416676":"#568186");
  }
  poly("#283353",202,174,236,174,231,199,207,199);
  poly("#a96662",219,174,236,174,231,198,217,198,224,190);
  poly("#df915e",230,175,236,175,231,198,226,198);
  rect(201,172,36,6,"#432d4d");
  rect(216,172,21,3,"#e1a171");
  rect(228,172,9,2,"#ffc37e");

  // Brass reading lamp with a pleated shade and pull chain.
  oval(434,222,30,5,"#532d37");
  oval(433,219,25,5,"#2d2030");
  oval(431,217,23,4,"#915043");
  oval(430,216,19,3,"#ad6b4a");
  rect(429,149,7,67,"#4f2d36");
  rect(429,152,2,61,"#f2a850");
  rect(431,152,1,59,"#a45f39");
  for (const [y,r] of [[212,7],[205,5],[196,6],[189,4],[161,5],[120,4]]) {
    oval(432,y,r,r-1,"#763c35");oval(430,y-1,r-2,r-2,"#cf7042");
    rect(428,y-2,2,3,"#ffe288");
  }
  line(450,151,450,181,"#7d453d");
  for(let y=155;y<=179;y+=3)rect(450,y,1,1,"#f6a759");
  oval(450,182,2,3,"#f5a950");
  glow(430,151,87,"#ff97379e");
  glow(430,157,56,"#ffb1438f");
  poly("#ffe393",412,121,451,121,465,158,398,158);
  for(let x=0;x<=8;x++) {
    const u=412+x*5,v=398+x*8.5;
    poly(x%2?"#efa252":"#ffd276",u,121,u+2,121,v+4,158,v,158);
  }
  oval(432,121,20,2,"#bb673f");
  rect(413,122,38,1,"#fff6ae");
  oval(432,158,33,4,"#ffa743");
  oval(432,158,32,3,"#fff6ad");
  glow(428,161,31,"#fff7a6b8");
  glow(430,192,48,"#ffaf4485");

  // Mug, rising steam and a bookmark tucked into an open book.
  oval(281,227,24,4,"#46293b");
  oval(289,211,8,8,"#fab772");
  oval(289,212,5,5,"#683849");
  rect(266,201,23,23,"#85494a");
  oval(277,222,11,4,"#ad6960");
  rect(269,202,20,21,"#d78360");
  rect(277,202,12,20,"#ffc47f");
  rect(285,202,3,17,"#ffe4a4");
  oval(277,201,12,3,"#ffdb97");
  oval(277,201,10,2,"#743841");
  rect(272,202,11,1,"#ab5741");
  for(let i=0;i<2;i++)for(let y=0;y<21;y++){
    rect(273+i*7+sin(y/4+i*2)*1.7,195-y,2,1,y<12?"#ffe8c57c":"#ffe9d241");
  }
  oval(276,259,64,5,"#271b30a1");
  poly("#502c3c",218,260,243,233,323,229,343,254,282,264);
  poly("#ae6553",219,257,247,232,325,231,342,253,282,261);
  poly("#dc9368",221,255,246,231,323,229,340,251,281,259);
  poly("#f5bc7f",222,253,246,230,271,229,283,234,280,257,267,253);
  poly("#ffe19e",283,234,296,229,321,228,339,249,295,252,280,257);
  line(283,234,280,255,"#b67554");
  for(let i=0;i<6;i++){
    line(250-i*3,234+i*3,273-i+roll(4),236+i*3,"#c58459");
    line(292-i,235+i*3,319+roll(5)+i,233+i*3,"#e0a464");
  }
  poly("#b74a46",281,246,284,246,295,263,291,261,290,264);
  line(237,253,261,230,"#573445",2);
  line(237,253,260,230,"#ffce78");
  rect(231,261,8,1,"#be7250");

  // Curled-up cat. Every colour belongs to the same evening light.
  oval(383,242,59,8,"#592c39");
  oval(383,236,57,9,"#483047");
  oval(381,233,54,9,"#9d4a4d");
  oval(383,231,54,9,"#dc7853");
  oval(390,222,36,17,"#813d3d");
  oval(388,220,36,17,"#d9824b");
  oval(388,218,34,16,"#ffbf71");
  oval(395,218,25,15,"#e9914e");
  oval(393,211,21,8,"#ffc369");
  oval(394,211,12,5,"#ffda7b");
  for(let i=0;i<3;i++) {
    poly("#be6040",387+i*8,205+i,391+i*8,205+i,395+i*8,216+i,391+i*8,212+i);
  }
  // paws and tail
  oval(358,235,15,4,"#984b40");
  oval(357,234,15,4,"#edab6f");
  oval(353,233,9,3,"#ffe6a1");
  rect(349,234,1,2,"#c47553");rect(352,234,1,2,"#c47553");
  oval(396,232,26,7,"#ac563d");
  oval(396,230,25,7,"#ed8e45");
  oval(391,229,24,5,"#ffbd64");
  for(let x=387;x<=407;x+=9)poly("#cc6843",x,225,x+5,224,x+2,231,x,232);
  oval(376,231,11,4,"#ffe299");
  // Ears, cheeks, amber forehead, closed eyes.
  poly("#9a4a41",343,217,345,199,357,209,371,210,382,201,379,221);
  poly("#ffc074",344,218,346,200,358,210,369,211,381,202,376,220);
  poly("#c86852",347,215,348,205,354,212);
  poly("#ca6c56",372,212,378,206,376,215);
  oval(361,221,19,12,"#bc6a48");
  oval(360,220,18,12,"#ffca7a");
  oval(362,216,12,7,"#ed8a49");
  oval(360,225,15,7,"#ffe8ac");
  poly("#ffe8ac",350,225,358,214,365,225);
  for(const x of [351,366]) {
    rect(x-3,221,1,1,"#6e3539");rect(x-2,222,5,1,"#64313a");rect(x+3,221,1,1,"#6e3539");
  }
  rect(357,225,3,1,"#b46051");
  rect(358,226,1,1,"#804044");
  line(348,226,337,225,"#ffe499");
  line(348,228,338,230,"#ffe499");
  line(368,226,381,225,"#fff1b5");
  line(368,228,380,231,"#ffe499");

  // A dark recess behind the menu, tapering into the curtain.
  const shade=c.createLinearGradient(0,0,261,0);
  shade.addColorStop(0,"#0d1021");
  shade.addColorStop(.53,"#101225ed");
  shade.addColorStop(.79,"#11132a80");
  shade.addColorStop(1,"#15152d00");
  rect(0,0,261,H,shade);
  glow(62,125,112,"#36355561");
  for(let i=0;i<37;i++)rect(roll(202),roll(285),1,1,"#ffcba340");
}
