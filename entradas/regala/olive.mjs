// Curves in a 90 × 110 drawing. The invitation and the vector PDF share this engraving.
export function olive() {
  const paths = [];
  function stroke(x, y, a, b, c, d, e, f) {
    paths.push([x,y,a,b,c,d,e,f]);
  }
  stroke(90,109,66,100,35,69,20,18);
  stroke(90,106,65,98,36,65,20,18);
  stroke(46,70,43,61,55,43,51,23);
  stroke(64,90,54,78,32,89,6,63);
  stroke(30,46,26,38,19,45,7,30);
  function leaf(x,y,tx,ty,w,curve) {
    const dx=tx-x,dy=ty-y,len=Math.hypot(dx,dy),nx=-dy/len,ny=dx/len;
    for(const scale of [-1,-.82,-.6,-.38,0,1]) {
      const m=curve+w*scale;
      stroke(x,y,x+dx*.32+nx*m,y+dy*.32+ny*m,x+dx*.68+nx*m*.7,y+dy*.68+ny*m*.7,tx,ty);
    }
  }
  leaf(23,28,12,1,3.8,2);
  leaf(29,43,31,9,4.6,-2);
  leaf(26,41,0,22,4.1,-3);
  leaf(37,59,5,45,4.2,2);
  leaf(47,60,38,26,4.3,1.5);
  leaf(50,41,53,6,4.3,-1.7);
  leaf(50,52,71,20,4.3,-3);
  leaf(52,77,73,43,5.2,-4);
  leaf(33,80,2,61,4,-2);
  leaf(48,84,12,89,4.3,3);
  leaf(66,92,37,106,4,3);
  leaf(70,95,80,60,5,-4);
  leaf(85,104,89,76,3.8,-2);
  for(const [x,y] of [[34,62],[58,84],[77,100]]) {
    stroke(x,y,x-5,y-3,x-11,y-1,x-14,y+3);
    leaf(x-12,y+1,x-23,y+5,4.4,0);
    stroke(x,y,x-2,y-6,x-7,y-7,x-9,y-7);
    leaf(x-8,y-7,x-17,y-13,4.3,0);
  }
  return paths;
}
export function engraving() {
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 90 110");
  svg.setAttribute("aria-hidden","true");
  const path=document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d",olive().map(v=>"M"+v.slice(0,2).join(" ")+"C"+v.slice(2).join(" ")).join(""));
  svg.append(path);
  return svg;
}
