import{PageGeometry,type PageTransform}from"./PageGeometry";import{PageGestureController}from"./PageGestureController";import{PageShadowRenderer}from"./PageShadowRenderer";import{PageCurl}from"./PageCurl";import{FlexiblePageCurl}from"./FlexiblePageCurl";
export interface TurnMotion{durationMs:number;curve:readonly [number,number,number,number];}
export type PageTurnState="IDLE"|"DRAGGING"|"COMPLETING"|"RETURNING"|"DISABLED";export type TurnDirection=1|-1;

/** Cubic-bezier sampled by hand: the settle now drives `progress` frame by frame so
 *  the leaf can bend on the way, which a single WAAPI transform tween cannot express. */
export function easeProgress(a:number,b:number,c:number,d:number,t:number):number{
  let low=0,high=1,guess=t;
  const bezier=(p1:number,p2:number,u:number)=>{const v=1-u;return 3*v*v*u*p1+3*v*u*u*p2+u*u*u;};
  for(let step=0;step<18;step+=1){const x=bezier(a,c,guess);if(Math.abs(x-t)<1e-4)break;x<t?low=guess:high=guess;guess=(low+high)/2;}
  return bezier(b,d,guess);
}

export class PageTurnEngine {
  public static readonly settleEasing="cubic-bezier(.22,.61,.36,1)";
  public static readonly settleCurve=[.22,.61,.36,1] as const;
  /** Long enough to read the leaf finishing, short enough not to feel stuck. */
  public static readonly completeMs=[500,800] as const;
  public static readonly restoreMs=[350,600] as const;
  /** A flick finishes the turn on its own - the range touch readers use (~0.3-0.4 px/ms).
   *  .55px/ms was faster than most thumbs swipe. */
  public static readonly flickVelocity=.3;
  /** The finger crossing back over where it started by this much, before the leaf has really moved,
   *  is the reader changing direction: the leaf is mounted again for the new one. */
  public static readonly redirectPixels=8;
  public static readonly redirectBeforeProgress=.12;
  /** A whole turn with no hand on the leaf - a click or an arrow key on the desktop Web.
   *  The settle curve above finishes a drag the hand already started: from rest it swept
   *  most of the leaf across in the first ~150ms, so a click read as the text swapping on
   *  a flat page. This one lifts, carries and lands the leaf at a readable pace. */
  public static readonly desktopTurn:TurnMotion={durationMs:1050,curve:[.45,.05,.3,1]};
  private stateValue:PageTurnState="IDLE";private readonly gesture=new PageGestureController();
  private frame=0;private pending:PageTransform|null=null;private velocity=0;private direction:TurnDirection=1;private pointerY=0;
  /* Covers stay with the approved rigid renderer. Internal leaves use only the
     continuous WebGL mesh: the legacy DOM curl is deliberately not mounted for them. */
  private gestureBounds:DOMRect|null=null;
  /** How far the leaf has come at most in this gesture: once it really lifted, it is never re-mounted. */
  private peak=0;
  public constructor(private readonly page:HTMLElement,private under:HTMLElement|null,private readonly commit:(direction:TurnDirection)=>void,private readonly geometry=new PageGeometry(),private readonly shadows=new PageShadowRenderer(),private readonly threshold=.3,private readonly coverCurl=new PageCurl(),private readonly flexible=new FlexiblePageCurl()){
    if(typeof requestAnimationFrame==="function")requestAnimationFrame(()=>{if(page.isConnected&&!this.isCover())this.flexible.prepare(page);});
  }

  public get state():PageTurnState{return this.stateValue;}
  /** Starts the snapshot before the drag becomes horizontal. It never hides content. */
  public prepare(x:number,y:number):void{
    if(this.isCover())return;
    this.gestureBounds=this.page.getBoundingClientRect();
    this.pointerY=y-this.bounds().top;
    this.flexible.prepare(this.page);
    this.flexible.setPointer(x-this.bounds().left,this.pointerY,0);
  }
  /* The leaf of a turn back is photographed in begin(), once the previous sheet is shown: at rest it is
     display:none, and a capture then came out a few dozen pixels wide - stretched over the whole leaf,
     it was the narrow strips of text and torn pieces of page seen on the Phoenix. */
  /** How far the finger has gone in the direction the leaf was lifted (0 when it went the other way).
   *  The direction is the one begin() mounted the 3D leaf for, and it holds for the whole gesture:
   *  its textures (going back, the previous page) were captured for it. Re-reading it from every
   *  sample turned the leaf the other way whenever the thumb wavered back past its start, and that
   *  frame showed the text mirrored. */
  private along(deltaX:number):number{return Math.max(0,this.direction===1?-deltaX:deltaX);}
  /** A thumb that first went the other way: the leaf is taken down and mounted again for the
   *  direction the finger is really going, with that direction's textures (going back, the
   *  previous page). It is never drawn for a direction it was not mounted for. */
  private redirect(direction:TurnDirection):void{
    // A cover turns as one rigid board, drawn from the live page: only its direction changes.
    if(this.isCover()){this.direction=direction;this.page.classList.toggle("page-turn--next",direction===1);this.page.classList.toggle("page-turn--previous",direction===-1);return;}
    this.flexible.unmount();this.under?.classList.remove("page-turn-under-active");
    this.direction=direction;
    this.page.classList.toggle("page-turn--next",direction===1);this.page.classList.toggle("page-turn--previous",direction===-1);
    if(this.page.classList.contains?.("reflow-sheet")){this.under=(direction===1?this.page.nextElementSibling:this.page.previousElementSibling) as HTMLElement|null;}
    this.under?.classList.add("page-turn-under-active");
    const mobilePrevious=this.page.classList.contains?.("reflow-sheet")===true&&direction===-1?this.under:null;
    this.flexible.mount(this.page,direction,mobilePrevious);
  }
  public begin(x:number,time=performance.now(),direction:TurnDirection=this.direction,y=this.page.clientHeight/2):boolean{
    if(this.stateValue!=="IDLE")return false;
    this.stateValue="DRAGGING";this.direction=direction;this.peak=0;this.gesture.start(x,time);this.pointerY=y-this.bounds().top;
    if(this.page.classList.contains?.("reflow-sheet"))this.under=(direction===1?this.page.nextElementSibling:this.page.previousElementSibling) as HTMLElement|null;
    this.page.classList.add("page-turn-active",direction===1?"page-turn--next":"page-turn--previous");this.page.style.willChange="transform";
    /* The page below is part of the scene before the first visual frame.  This is
       * deliberately done in begin(), not when the gesture finishes. */
    this.under?.classList.add("page-turn-under-active");
    if(this.isCover())this.coverCurl.mount(this.page);
    else {
      /* On a single-sheet reader the physical back differs by direction: moving
         forward reveals the prepared next-page verso; moving back carries the
         previous sheet, already rendered below. A desktop leaf owns its own verso. */
      const mobilePrevious=this.page.classList.contains?.("reflow-sheet")===true&&direction===-1?this.under:null;
      this.flexible.mount(this.page,direction,mobilePrevious);
      this.flexible.setPointer(x-this.bounds().left,this.pointerY,0);
    }
    return true;
  }
  public move(x:number,time=performance.now(),y=this.pointerY+this.bounds().top):number{
    if(this.stateValue!=="DRAGGING")return 0;
    const sample=this.gesture.update(x,time);this.velocity=sample.velocityX;this.pointerY=y-this.bounds().top;
    const reversed=this.direction===1?sample.deltaX>PageTurnEngine.redirectPixels:sample.deltaX<-PageTurnEngine.redirectPixels;
    if(reversed&&this.peak<PageTurnEngine.redirectBeforeProgress)this.redirect(this.direction===1?-1:1);
    if(!this.isCover())this.flexible.setPointer(x-this.bounds().left,this.pointerY,sample.velocityX);
    this.pending=this.geometry.calculate(this.along(sample.deltaX),this.page.clientWidth,this.direction);this.peak=Math.max(this.peak,this.pending.progress);
    this.schedule();return this.pending.progress;
  }
  public async end(x:number,time=performance.now(),y=this.pointerY+this.bounds().top):Promise<boolean>{
    if(this.stateValue!=="DRAGGING")return false;
    const sample=this.gesture.finish(x,time);this.velocity=sample.velocityX;this.pointerY=y-this.bounds().top;
    if(!this.isCover())this.flexible.setPointer(x-this.bounds().left,this.pointerY,sample.velocityX);
    const transform=this.geometry.calculate(this.along(sample.deltaX),this.page.clientWidth,this.direction);
    this.apply(transform);
    const complete=this.shouldComplete(transform.progress,this.velocity,this.direction);
    await this.settle(complete,transform);
    if(complete)this.commit(this.direction);
    this.reset();return complete;
  }
  public cancel():Promise<void>{
    if(this.stateValue!=="DRAGGING")return Promise.resolve();
    const current=this.pending??this.geometry.calculate(0,this.page.clientWidth,this.direction);
    return this.settle(false,current).then(()=>this.reset());
  }
  public shouldComplete(progress:number,velocityX:number,direction:TurnDirection):boolean{
    return progress>=this.threshold||Math.abs(velocityX)>=PageTurnEngine.flickVelocity&&(direction===1?velocityX<0:velocityX>0);
  }
  /** Without `motion` this is exactly the phone's turn. `motion` is the desktop Web's
   *  full turn: the leaf starts at rest and the whole 0..1 sweep is animated. */
  public async programmatic(direction:TurnDirection,motion?:TurnMotion):Promise<boolean>{
    if(!this.begin(direction===1?this.page.clientWidth:0,performance.now(),direction))return false;
    const start=this.geometry.atProgress(motion?0:.08,this.page.clientWidth,direction);
    this.apply(start);await this.settle(true,start,motion);this.commit(direction);this.reset();return true;
  }
  public disable():void{this.stateValue="DISABLED";}

  private schedule():void{
    if(this.frame)return;
    this.frame=requestAnimationFrame(()=>{this.frame=0;if(this.pending)this.apply(this.pending)});
  }
  private apply(value:PageTransform):void{
    this.page.classList.toggle("page-turn--next",this.direction===1);
    this.page.classList.toggle("page-turn--previous",this.direction===-1);
    if(this.page.classList.contains?.("reflow-sheet")){
      const under=(this.direction===1?this.page.nextElementSibling:this.page.previousElementSibling) as HTMLElement|null;
      if(under!==this.under){this.under?.classList.remove("page-turn-under-active");this.under=under;this.under?.classList.add("page-turn-under-active");}
    }
    if(this.isCover()){
      if(this.coverCurl.mounted)this.coverCurl.apply(value.progress,PageGeometry.landingAngle,this.direction);
      else{this.page.style.transformOrigin=value.origin;this.page.style.transform=`translateX(${value.translateX}px) translateZ(${value.translateZ}px) rotateY(${value.angle}deg)`;}
    }else this.flexible.apply(value.progress,PageGeometry.landingAngle,this.direction);
    this.shadows.render(this.page,this.under,value);
  }
  /** Swings the leaf to its landing angle (or back to the gutter) and STOPS there.
   *  Clearing is deliberately left to reset(), which runs only after the new spread has
   *  been committed - otherwise the leaf snapped back to 0deg still carrying the old
   *  page for one frame, which read as a flicker. */
  private settle(complete:boolean,current:PageTransform,motion?:TurnMotion):Promise<void>{
    this.stateValue=complete?"COMPLETING":"RETURNING";
    cancelAnimationFrame(this.frame);this.frame=0;
    const from=current.progress,to=complete?1:0;
    /* The finishing move is deliberately unhurried: the reader has to see the leaf let
       go of the gutter, sag and leave. Duration scales with how far is left to go. */
    const span=complete?PageTurnEngine.completeMs:PageTurnEngine.restoreMs;
    const duration=motion?.durationMs??span[0]+(span[1]-span[0])*Math.min(1,Math.abs(to-from));
    const curve=motion?.curve??PageTurnEngine.settleCurve;
    const width=this.page.clientWidth||1;
    if(typeof requestAnimationFrame!=="function")return Promise.resolve();
    return new Promise(resolve=>{
      const started=performance.now();
      const step=()=>{
        const t=Math.min(1,(performance.now()-started)/duration);
        const eased=easeProgress(...curve,t);
        this.apply(this.geometry.atProgress(from+(to-from)*eased,width,this.direction));
        if(t<1){this.frame=requestAnimationFrame(step);return;}
        this.frame=0;resolve();
      };
      this.frame=requestAnimationFrame(step);
    });
  }
  private reset():void{
    cancelAnimationFrame(this.frame);this.frame=0;this.pending=null;this.gestureBounds=null;
    this.flexible.unmount();
    this.coverCurl.unmount();
    this.page.style.transform="";this.page.style.transformOrigin="";this.page.style.willChange="";
    this.page.classList.remove("page-turn-active","page-turn--next","page-turn--previous");
    this.shadows.clear(this.page,this.under);this.under?.classList.remove("page-turn-under-active");this.stateValue="IDLE";
  }
  private isCover():boolean{return this.page.classList.contains?.("reflow-sheet--cover")===true||this.page.classList.contains?.("open-book-page--cover")===true;}
  private bounds():DOMRect{return this.gestureBounds??this.page.getBoundingClientRect?.()??({left:0,top:0,width:this.page.clientWidth,height:this.page.clientHeight} as DOMRect);}
}
