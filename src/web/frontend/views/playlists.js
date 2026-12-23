export const bindings = [];

export const template = `
  <section class="music-playlists-page" aria-label="歌单">
    <music-library :inline="true" :music="music" :library="music.library"></music-library>
  </section>
`;

export function setup(root) {
  root.music.library.openStandalone();
  Vue.onBeforeUnmount(root.music.library.leavePage);
  return {};
}
