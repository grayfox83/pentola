import type { LineInterface } from "../interfaces/LineInterface";
import type { SceneInterface } from "../interfaces/SceneInterface";

export type PlayEntry = LineInterface | SceneInterface;

export function isScene(entry: PlayEntry): entry is SceneInterface {
  return (
    typeof entry === "object" &&
    entry !== null &&
    "scene" in entry &&
    typeof entry.scene?.n === "number"
  );
}
