const { horseDetailChapters } = require('./editorial-overrides.js');

// catalog service. Dependencies are explicit live ports.
exports.createService = function (deps) {
  const editorial = deps.editorial;
  const listKinds = {
    events: 'event', venues: 'venue', songs: 'song', albums: 'album', 'voice-actors': 'voice',
  };
  const collections = { works: 'anime', songs: 'song', catalog_songs: 'song', events: 'event', albums: 'album', voice_actors: 'voice' };
  function applyEditorial(path, result, state) {
    if (!result || !state?.rows.length) return result;
    const apply = (kind, row) => editorial.apply(kind, row, row?.id, state);
    const output = { ...result };
    const name = path.split('/').at(-1);
    const kind = listKinds[name];
    if (kind && Array.isArray(output.items)) output.items = output.items.map(row => apply(kind, row));
    if (['event', 'venue', 'song', 'album', 'horse'].includes(name) && output[name]) output[name] = apply(name, output[name]);
    for (const [key, type] of Object.entries(collections)) {
      if (Array.isArray(output[key])) output[key] = output[key].map(row => apply(type, row));
    }
    if (output.appearance) {
      output.appearance = { ...output.appearance, events: (output.appearance.events || []).map(row =>
        editorial.apply('event', row, row.event_id || row.id, state)) };
    }
    return output;
  }

  function listEdit(kind, state) {
    if (!state?.rows.some(row => row.kind === kind)) return undefined;
    return (row, id = row.id) => editorial.apply(kind, row, id, state);
  }

  async function albumListing(params) {
    const state = editorial?.snapshot();
    const raw = await deps.catalogStore.albums(params, listEdit('album', state));
    const data = raw;
    return { data, revision: state?.revision || '' };
  }

  function handleHomeSummary(res) {
    deps.catalogStore
      .home()
      .then(async data => {
        const state = editorial?.snapshot();
        const edit = listEdit('event', state);
        const nextEvent = edit && deps.catalogStore.editedNextEvent ? await deps.catalogStore.editedNextEvent(edit) : data.nextEvent;
        deps.sendJson(res, 200, { ...data, nextEvent }, {
          cacheControl: 'public, no-cache',
          etag: catalogEtag(data.build_id, "home:" + (data.business_date || require('../shared/business-date.js').today()) + (state?.revision || '')),
        });
      })
      .catch(() =>
        deps.sendJson(res, 500, { error: "home summary unavailable" }),
      );
  }

  function catalogEtag(buildId, scope) {
    const digest = deps.crypto
      .createHash("sha1")
      .update(String(scope || ""))
      .digest("hex")
      .slice(0, 12);
    return '"catalog-' + buildId + "-" + digest + '"';
  }

  function sendCatalogResult(req, res, result, scope, editorialRevision = '') {
    if (!result) {
      deps.sendJson(res, 404, { error: "catalog entry not found" });
      return;
    }
    deps.sendJson(res, 200, result, {
      cacheControl: 'public, no-cache',
      etag: catalogEtag(
        result.build_id || [result.anime_build_id, result.music_build_id].filter(Boolean).join(':'),
        scope + ':' + editorialRevision +
          (req.url.startsWith("/api/catalog/events")
            ? ":" + (result.business_date || require('../shared/business-date.js').today())
            : ""),
      ),
    });
  }

  async function handleCatalogApi(req, res, urlPath, params) {
    try {
      const state = editorial?.snapshot();
      let result;
      if (urlPath === '/api/catalog/revision') {
        const { buildId } = await deps.catalogStore.get();
        return deps.sendJson(res, 200, { build_id: buildId, revision: state?.revision || '' }, { cacheControl: 'no-store' });
      }
      if (urlPath === "/api/catalog/character" && deps.characterDetail) {
        return deps.sendJson(res, 200, await deps.characterDetail(params.get('id')), { cacheControl: 'no-cache' });
      }
      if (urlPath === "/api/catalog/anime") {
        const scope = params.get("scope") || "index";
        if (
          ![
            "index",
            "graph",
            "people",
            "work",
            "work-episodes",
            "person",
            "unit",
            "entity",
          ].includes(scope)
        ) {
          deps.sendJson(res, 400, { error: "invalid anime scope" });
          return;
        }
        result = await deps.animeStore.response(scope, params.get("id") || "");
      } else if (urlPath === "/api/catalog/anime-media") {
        const work = await deps.animeStore.response(
          params.get("unit") ? "unit" : "work",
          params.get("unit") || params.get("id") || "",
        );
        if (!work) {
          sendCatalogResult(req, res, null, req.url);
          return;
        }
        const songs = new Set(
          work.relations
            .filter((row) => row.target_type === "song")
            .map((row) => row.target_id),
        );
        work.units.forEach((unit) =>
          (unit.music_cues || []).forEach((cue) => {
            if (cue.song_id) songs.add(cue.song_id);
          }),
        );
        if (params.get("kind") === "events") songs.clear();
        const events = new Set(
          work.relations
            .filter((row) => row.target_type === "event")
            .map((row) => row.target_id),
        );
        if (params.get('kind') === 'music') events.clear();
        const albumIds = new Set(work.relations.filter(row => row.target_type === 'album').map(row => row.target_id));
        const snapshot = await deps.catalogStore.get();
        const albumRows = params.get('kind') === 'events' ? [] : await deps.catalogStore.albumSummaries(Array.from(albumIds), snapshot);
        const songRows = await Promise.all(
          Array.from(songs, (id) => deps.catalogStore.song(id, snapshot)),
        );
        const eventRows = await Promise.all(
          Array.from(events, (id) => deps.catalogStore.event(id, undefined, snapshot)),
        );

        result = {
          anime_build_id: work.build_id,
          music_build_id: snapshot.buildId,
          songs: songRows.filter(Boolean).map((row) => row.song),
          events: eventRows.filter(Boolean).map((row) => row.event),
          albums: albumRows,
        };
      } else if (urlPath === "/api/catalog/events")
        result = await deps.catalogStore.events(params, listEdit('event', state));
      else if (urlPath === "/api/catalog/event")
        result = await deps.catalogStore.event(
          params.get("id"),
          params.get("legacy"),
        );
      else if (urlPath === "/api/catalog/venues")
        result = await deps.catalogStore.venues(params, listEdit('venue', state));
      else if (urlPath === "/api/catalog/venue")
        result = await deps.catalogStore.venue(params.get("id"));
      else if (urlPath === "/api/catalog/songs")
        result = await deps.catalogStore.songs(params, listEdit('song', state));
      else if (urlPath === "/api/catalog/song")
        result = await deps.catalogStore.song(params.get("id"), undefined, params.get("recording"));
      else if (urlPath === "/api/catalog/creators")
        result = await deps.catalogStore.creators(params);
      else if (urlPath === "/api/catalog/creator")
        result = await deps.catalogStore.creator(params.get("id"));
      else if (urlPath === "/api/catalog/albums")
        result = await deps.catalogStore.albums(params, listEdit('album', state));
      else if (urlPath === "/api/catalog/album")
        result = await deps.catalogStore.album(
          params.get("id"),
          params.get("name"),
        );
      else if (urlPath === "/api/catalog/voice-actors")
        result = await deps.catalogStore.voices(params, listEdit('voice', state));
      else if (urlPath === "/api/catalog/horses")
        result = await deps.horseStore.index(params, editorial && (row => editorial.apply('horse', row, row.id, state)));
      else if (urlPath === "/api/catalog/horse") {
        result = await deps.horseStore.detail(params.get("id"));
        if (result && deps.racingStore) {
          const racing = await deps.racingStore.query(new URLSearchParams({kind:'horses',id:params.get('id')}), { editorial, state });
          if (racing) result = {
            ...result, horse: horseDetailChapters(result.horse, racing.item?.paragraphs),
            racing: racing.item, card_id: racing.card_id, race_id: racing.race_id,
            build_id: result.build_id + ':' + racing.build_id,
          };
        }
      }
      else if (urlPath === "/api/catalog/racing")
        result = await deps.racingStore.query(params, { editorial, state });
      else if (urlPath === "/api/catalog/appearance") {
        const type = params.get("type");
        if (type !== "character" && type !== "voice_actor") {
          deps.sendJson(res, 400, { error: "invalid appearance type" });
          return;
        }
        result = await deps.catalogStore.appearance(
          type,
          params.get("id") || "",
        );
      } else {
        deps.sendJson(res, 404, { error: "unknown catalog endpoint" });
        return;
      }
      if (result && (urlPath === '/api/catalog/events' || urlPath === '/api/catalog/event'))
        result = { ...result, revision: state?.revision || '' };
      const listed = Object.hasOwn(listKinds, urlPath.split('/').at(-1));
      sendCatalogResult(req, res, listed ? result : applyEditorial(urlPath, result, state), req.url, state?.revision);
    } catch (error) {
      deps.sendJson(res, 503, { error: "catalog temporarily unavailable" });
    }
  }
  return { handleHomeSummary, handleCatalogApi, albumListing };
};
