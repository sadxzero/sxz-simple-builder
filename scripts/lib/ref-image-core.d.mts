export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export class RasterCanvas implements RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
  constructor(width: number, height: number, fillRgba?: number[]);
  static fromImage(img: RgbaImage): RasterCanvas;
  clone(): RasterCanvas;
  setPixel(x: number, y: number, color: number[]): void;
  fillRect(x0: number, y0: number, x1: number, y1: number, color: number[]): void;
  strokeRect(x0: number, y0: number, x1: number, y1: number, color: number[], width?: number): void;
  drawLine(x0: number, y0: number, x1: number, y1: number, color: number[], width?: number): void;
  drawEllipseOutline(x0: number, y0: number, x1: number, y1: number, color: number[], width?: number): void;
  fillEllipse(x0: number, y0: number, x1: number, y1: number, color: number[]): void;
  fillPolygon(points: [number, number][], color: number[]): void;
  drawText(x: number, y: number, text: string, color?: number[], scale?: number, bgColor?: number[] | null): void;
  paste(src: RgbaImage, dx: number, dy: number): void;
  crop(x0: number, y0: number, x1: number, y1: number): RasterCanvas;
  resize(newW: number, newH: number): RasterCanvas;
}

export function decodePng(buf: Buffer): RgbaImage;
export function encodePng(width: number, height: number, rgba: Uint8Array, opts?: { alpha?: boolean; level?: number }): Buffer;
export function decodeJpegBaseline(buf: Buffer): RgbaImage;
export function decodeViaOsFallback(filePath: string): RgbaImage;
export function loadImage(filePath: string): RgbaImage;
export function savePng(filePath: string, img: RgbaImage, opts?: { alpha?: boolean; level?: number }): void;
export function compositeOnWhite(img: RgbaImage): RgbaImage;
