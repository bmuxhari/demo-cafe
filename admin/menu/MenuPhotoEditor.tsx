/* Edit item > 3 Photo: the photo editor that opens in place after "Upload photo" or "Edit photo".
   Crop (to the 4 : 3 shape of the menu cards), zoom, turn, a ready-made filter or the 4 sliders,
   then "Use this photo" turns it into a WebP photo of at most 1200 × 900 in the browser.
   Nothing is uploaded here: MenuItemModal keeps the WebP and saveMenuItem uploads it on "Save changes". */
import { useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { RotateCcw, RotateCw } from "lucide-react";
import { AdminButton } from "../components/AdminButton";
import { FilterPills } from "../components/FilterPills";
import styles from "./MenuPage.module.css";

type PhotoLook = { brightness: number; contrast: number; saturation: number; warmth: number }; // the CSS filter amounts, 1 = as it is (warmth 0)
type LookKey = "original" | "bright" | "warm" | "rich" | "soft" | "black-and-white";

const ORIGINAL_LOOK: PhotoLook = { brightness: 1, contrast: 1, saturation: 1, warmth: 0 };
const READY_LOOKS: { key: LookKey; label: string; look: PhotoLook }[] = [
  { key: "original", label: "Original", look: ORIGINAL_LOOK },
  { key: "bright", label: "Bright", look: { brightness: 1.12, contrast: 1.05, saturation: 1.05, warmth: 0 } },
  { key: "warm", label: "Warm", look: { brightness: 1.04, contrast: 1.02, saturation: 1.1, warmth: 0.18 } },
  { key: "rich", label: "Rich", look: { brightness: 1, contrast: 1.15, saturation: 1.3, warmth: 0 } },
  { key: "soft", label: "Soft", look: { brightness: 1.06, contrast: 0.9, saturation: 0.9, warmth: 0.05 } },
  { key: "black-and-white", label: "Black & white", look: { brightness: 1.02, contrast: 1.1, saturation: 0, warmth: 0 } },
];
const SLIDERS: { key: keyof PhotoLook; label: string; min: number; max: number }[] = [
  { key: "brightness", label: "Brightness", min: 0.5, max: 1.5 },
  { key: "contrast", label: "Contrast", min: 0.5, max: 1.5 },
  { key: "saturation", label: "Colour", min: 0, max: 2 },
  { key: "warmth", label: "Warmth", min: 0, max: 0.6 },
];

const PHOTO_WIDTH = 1200;          // the saved photo is at most 1200 × 900
const PHOTO_ASPECT = 4 / 3;        // the shape of the menu cards on the site and in the admin
const MOST_BYTES = 2 * 1024 * 1024; // the bucket takes up to 2 MB (016_menu-photos-storage.sql)

/* The same look as a CSS filter, for the live preview; makeWebp paints exactly these steps into the photo */
const cssFilterOf = (look: PhotoLook) => `brightness(${look.brightness}) contrast(${look.contrast}) saturate(${look.saturation}) sepia(${look.warmth})`;

export function loadPhoto(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous"; // uploaded photos come from Supabase Storage, which allows this
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("This photo could not be opened. Use a JPG, PNG or WebP photo."));
    image.src = src;
  });
}

/* A big phone photo is first made smaller (longest side 2400) so cropping stays quick and phones don't run out of memory */
export async function photoReadyToEdit(file: File): Promise<string> {
  const fileLink = URL.createObjectURL(file);
  const image = await loadPhoto(fileLink).catch((problem) => { URL.revokeObjectURL(fileLink); throw problem; });
  const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
  if (scale === 1) return fileLink;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.naturalWidth * scale);
  canvas.height = Math.round(image.naturalHeight * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(fileLink);
  const smaller = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!smaller) throw new Error("This photo could not be opened. Use a JPG, PNG or WebP photo.");
  return URL.createObjectURL(smaller);
}

/* The CSS filter steps (brightness, contrast, saturate, sepia, in that order) painted into the pixels,
   so the saved photo looks like the preview in every browser */
function paintLook(canvas: HTMLCanvasElement, look: PhotoLook) {
  if (look.brightness === 1 && look.contrast === 1 && look.saturation === 1 && look.warmth === 0) return;
  const context = canvas.getContext("2d")!;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  const { brightness: b, contrast: c, saturation: s } = look, w = 1 - look.warmth;
  const clamp = (value: number) => (value < 0 ? 0 : value > 255 ? 255 : value);
  for (let place = 0; place < data.length; place += 4) {
    let red = clamp(data[place] * b), green = clamp(data[place + 1] * b), blue = clamp(data[place + 2] * b);
    red = clamp(red * c + 128 * (1 - c)); green = clamp(green * c + 128 * (1 - c)); blue = clamp(blue * c + 128 * (1 - c));
    [red, green, blue] = [
      clamp((0.213 + 0.787 * s) * red + (0.715 - 0.715 * s) * green + (0.072 - 0.072 * s) * blue),
      clamp((0.213 - 0.213 * s) * red + (0.715 + 0.285 * s) * green + (0.072 - 0.072 * s) * blue),
      clamp((0.213 - 0.213 * s) * red + (0.715 - 0.715 * s) * green + (0.072 + 0.928 * s) * blue),
    ];
    [red, green, blue] = [
      clamp((0.393 + 0.607 * w) * red + (0.769 - 0.769 * w) * green + (0.189 - 0.189 * w) * blue),
      clamp((0.349 - 0.349 * w) * red + (0.686 + 0.314 * w) * green + (0.168 - 0.168 * w) * blue),
      clamp((0.272 - 0.272 * w) * red + (0.534 - 0.534 * w) * green + (0.131 + 0.869 * w) * blue),
    ];
    data[place] = red; data[place + 1] = green; data[place + 2] = blue;
  }
  context.putImageData(pixels, 0, 0);
}

/* Turn, crop, shrink to 1200 wide, paint the look, and save as WebP (smaller quality only if it would pass 2 MB) */
async function makeWebp(src: string, area: Area, rotation: number, look: PhotoLook): Promise<Blob> {
  const image = await loadPhoto(src);
  const turn = (rotation * Math.PI) / 180;
  const turnedWidth = Math.round(Math.abs(Math.cos(turn)) * image.naturalWidth + Math.abs(Math.sin(turn)) * image.naturalHeight);
  const turnedHeight = Math.round(Math.abs(Math.sin(turn)) * image.naturalWidth + Math.abs(Math.cos(turn)) * image.naturalHeight);
  const turned = document.createElement("canvas");
  turned.width = turnedWidth;
  turned.height = turnedHeight;
  const turnedContext = turned.getContext("2d")!;
  turnedContext.translate(turnedWidth / 2, turnedHeight / 2);
  turnedContext.rotate(turn);
  turnedContext.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);

  const scale = Math.min(1, PHOTO_WIDTH / area.width);
  const photo = document.createElement("canvas");
  photo.width = Math.max(1, Math.round(area.width * scale));
  photo.height = Math.max(1, Math.round(area.height * scale));
  const photoContext = photo.getContext("2d")!;
  photoContext.imageSmoothingQuality = "high";
  photoContext.drawImage(turned, area.x, area.y, area.width, area.height, 0, 0, photo.width, photo.height);
  paintLook(photo, look);

  for (const quality of [0.82, 0.7, 0.55]) {
    const webp = await new Promise<Blob | null>((resolve) => photo.toBlob(resolve, "image/webp", quality));
    if (!webp || webp.type !== "image/webp") throw new Error("This browser can't make WebP photos. Please use Chrome or Edge.");
    if (webp.size <= MOST_BYTES) return webp;
  }
  throw new Error("This photo is too big even after making it smaller. Try another photo.");
}

type MenuPhotoEditorProps = {
  src: string;                                  // the photo to edit: a picked file, or the item's current photo
  itemName: string;
  onDone: (webp: Blob) => void;
  onCancel: () => void;
};

export function MenuPhotoEditor({ src, itemName, onDone, onCancel }: MenuPhotoEditorProps) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [croppedArea, setCroppedArea] = useState<Area | null>(null);
  const [look, setLook] = useState<PhotoLook>(ORIGINAL_LOOK);
  const [lookKey, setLookKey] = useState<LookKey | "own">("original");
  const [isMaking, setIsMaking] = useState(false);
  const [problem, setProblem] = useState("");

  function chooseLook(key: LookKey) {
    setLookKey(key);
    setLook(READY_LOOKS.find((ready) => ready.key === key)!.look);
  }
  function slide(key: keyof PhotoLook, value: number) {
    setLook((current) => ({ ...current, [key]: value }));
    setLookKey("own"); // moved by hand: no ready-made look is shown as chosen
  }
  async function usePhoto() {
    if (!croppedArea || isMaking) return;
    setIsMaking(true);
    setProblem("");
    try { onDone(await makeWebp(src, croppedArea, rotation, look)); }
    catch (makeProblem) { setProblem(makeProblem instanceof Error ? makeProblem.message : "The photo could not be made. Please try again."); }
    finally { setIsMaking(false); }
  }

  return (
    <div className={styles["menu-photo-editor"]}>
      <div className={styles["menu-photo-editor-crop-area"]} role="group" aria-label={`Crop the photo of ${itemName || "this item"}`}>
        <Cropper
          image={src}
          crop={crop}
          zoom={zoom}
          rotation={rotation}
          aspect={PHOTO_ASPECT}
          onCropChange={setCrop}
          onZoomChange={setZoom}
          onCropComplete={(_, areaPixels) => setCroppedArea(areaPixels)}
          style={{ mediaStyle: { filter: cssFilterOf(look) } }}
        />
      </div>
      <p className={styles["menu-photo-editor-help"]}>Drag the photo to choose what shows. Pinch or use Zoom to get closer.</p>

      <div className={styles["menu-photo-editor-turn-row"]}>
        <label className={styles["menu-photo-editor-slider"]}>
          <span>Zoom</span>
          <input type="range" min={1} max={3} step={0.01} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} />
        </label>
        <AdminButton variant="secondary" isSmall Icon={RotateCcw} onClick={() => setRotation((turn) => (turn + 270) % 360)}>Turn left</AdminButton>
        <AdminButton variant="secondary" isSmall Icon={RotateCw} onClick={() => setRotation((turn) => (turn + 90) % 360)}>Turn right</AdminButton>
      </div>

      <div className={styles["menu-photo-editor-looks"]}>
        <p className={styles["menu-photo-editor-label"]}>Filter</p>
        <FilterPills options={READY_LOOKS.map(({ key, label }) => ({ key, label }))} activeKey={lookKey as LookKey} onChange={chooseLook} groupLabel="Photo filter" />
      </div>

      <div className={styles["menu-photo-editor-sliders"]}>
        {SLIDERS.map((slider) => (
          <label key={slider.key} className={styles["menu-photo-editor-slider"]}>
            <span>{slider.label}</span>
            <input type="range" min={slider.min} max={slider.max} step={0.01} value={look[slider.key]} onChange={(event) => slide(slider.key, Number(event.target.value))} />
          </label>
        ))}
      </div>

      {problem && <p className={styles["menu-modal-add-on-error"]} role="alert">{problem}</p>}
      <div className={styles["menu-modal-add-on-editor-buttons"]}>
        <AdminButton variant="secondary" isSmall onClick={onCancel}>Cancel</AdminButton>
        <AdminButton isSmall onClick={() => void usePhoto()} disabled={!croppedArea || isMaking}>{isMaking ? "Making the photo…" : "Use this photo"}</AdminButton>
      </div>
    </div>
  );
}
