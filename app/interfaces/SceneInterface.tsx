/** Заголовок сцены внутри `lines`. Реплики после него относятся к этой сцене. */
export interface SceneInterface {
  scene: {
    n: number;
    /** Короткое имя из либретто: «Трактир». */
    title: string;
  };
  /** Ремарки смены сцены, без колонки роли. */
  action?: string[];
}
