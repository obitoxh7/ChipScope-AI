export interface MinimapBackgroundKey {coordinates:object;bounds:object;width:number;height:number;dpr:number}
/** One bounded detached raster for static minimap work. The live viewport
 * overlay is drawn separately. No OffscreenCanvas, worker or geometry cache. */
export class MinimapBackground {
  private canvas:HTMLCanvasElement|null=null;
  private key:MinimapBackgroundKey|null=null;
  constructor(private readonly create=()=>document.createElement('canvas')){}
  paint(target:CanvasRenderingContext2D,key:MinimapBackgroundKey,draw:(context:CanvasRenderingContext2D)=>void):boolean{
    if(!Number.isSafeInteger(key.width)||!Number.isSafeInteger(key.height)||key.width<=0||key.height<=0||key.width*key.height>512*512||!Number.isFinite(key.dpr)||key.dpr<=0)return false;
    try{
      const old=this.key;
      if(!this.canvas||!old||old.coordinates!==key.coordinates||old.bounds!==key.bounds||old.width!==key.width||old.height!==key.height||old.dpr!==key.dpr){
        const canvas=this.canvas||this.create();canvas.width=key.width;canvas.height=key.height;const context=canvas.getContext('2d');if(!context){this.canvas=null;this.key=null;return false;}draw(context);this.canvas=canvas;this.key={...key};
      }
      target.drawImage(this.canvas,0,0);return true;
    }catch{this.canvas=null;this.key=null;return false;}
  }
}
