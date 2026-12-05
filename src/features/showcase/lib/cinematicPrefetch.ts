/**
 * The universe's code: a few megabytes, loaded on demand. Hovering or focusing
 * anything that leads there starts the download, so a click that follows has
 * less to wait for. Calling it again returns the same import.
 */
export const importCinematic = () => import("../../../App");

export const prefetchCinematic = () => {
  void importCinematic();
};
