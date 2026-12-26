// Local visual QA only. Run once per workspace at 1440 x 900 in Fit.
(() => {
  // Targets with the layout bar in a row of 42 below the canvas.
  const widths = {Essentials:1062, Studio:918, Focus:1306};
  const mode = prompt("Current workspace (Essentials, Studio or Focus)", "Essentials");
  if (!Object.hasOwn(widths,mode)) throw Error("Unknown workspace");
  if (innerWidth !== 1440 || innerHeight !== 900) throw Error("Set viewport to 1440 x 900 CSS pixels");
  function rect(id) {
    const items = [...document.querySelectorAll('[data-testid="'+id+'"]')].filter(e=>e.getClientRects().length);
    if(items.length!==1) throw Error("Expected one visible "+id);
    return items[0].getBoundingClientRect();
  }
  const p=rect("active-paper"), d=rect("layout-dock");
  const checks = {
    width: Math.abs(p.width/widths[mode]-1)<=0.05,
    ratio: Math.abs(p.width/p.height-2)<0.02,
    visible: [p,d].every(r=>r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight && r.width>0 && r.height>0),
    below: d.top>=p.bottom,
    centered: Math.abs(d.left+d.width/2-p.left-p.width/2)<=8
  };
  console.table({mode,width:p.width,height:p.height,target:widths[mode],...checks});
  if(Object.values(checks).includes(false)) throw Error("Check paper and dock geometry");
})();
