const paths = {events:'race-series',races:'races',people:'racing-people',farms:'farms',clubs:'clubs',courses:'racecourses',horses:'horses'};
const labels = {events:'赛事',races:'具体比赛',people:'人物',farms:'牧场',clubs:'俱乐部',courses:'赛马场',horses:'原型马'};
const defaultTab = kind => kind==='races'?'results':kind==='events'?'records':'profile';
const isRaceReplay = source => /回放|视频|映像/.test(source.label||'');
export function createRacing(deps) {
  const racingActive = deps.ref(false), racingKind = deps.ref('events'), racingDetail = deps.ref(null), racingTargetId=deps.ref('');
  const racingList = deps.ref([]), racingTotal = deps.ref(0), racingPage = deps.ref(1), racingQuery = deps.ref('');
  const racingMatches = deps.ref([]), racingMatchesTotal = deps.ref(0);
  const racingTab = deps.ref('profile'), racingRole = deps.ref(''), racingRow = deps.ref(''), racingCard = deps.ref(null);
  const racingCardId=deps.ref(''), racingCardError=deps.ref(''), racingCardLoading=deps.ref(false), racingPedigreeError=deps.ref('');
  const positivePage=value=>Number.isSafeInteger(Number(value)) && Number(value)>0 ? Number(value) : 1;
  const searchText=value=>(window.UmaSearch?.normalize ? window.UmaSearch.normalize(value) : String(value||'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()).replace(/[‘’]/g,"'").replace(/[‐‑‒–—−－]/g,'-').replace(/・/g,'·');
  const racingFiltered=deps.computed(()=>Boolean(racingQuery.value || Object.values(racingFilter.value).some(Boolean)));
  const racingRecordsFiltered=deps.computed(()=>Boolean(racingRecordQuery.value || racingRecordHorse.value || racingRecordYear.value || racingRecordPlace.value));
  const racingSectionLabel=deps.computed(()=>({profile:'资料',results:'赛果',records:'比赛记录',pedigree:'血统资料',tracks:'赛道资料',related:'关联赛马娘',visits:'见学资料',anime:'关联动画',images:'图片'}[racingTab.value]||'栏目资料'));
  const racingNode=deps.ref(''), racingHonorId=deps.ref('');
  const racingPrizesOpen=deps.ref(false), racingSummaryOpen=deps.ref(false);
  const racingSourcesOpen=deps.ref(false);
  const racingFailedCover=deps.ref('');
  const racingError = deps.ref(''), racingLoading = deps.ref(false), racingFilters = deps.ref({}), racingFilter = deps.ref({});
  const racingRecordQuery=deps.ref(''),racingRecordHorse=deps.ref(''),racingRecordYear=deps.ref(''),racingRecordPlace=deps.ref(''),racingRecordPage=deps.ref(1);
  const racingCourseOpen=deps.ref([]);
  let recordInputActive=false;
  function finishRecordInput(){recordInputActive=false;}
  let request = 0, cardRequest = 0;
  const racingLabel = deps.computed(() => racingKind.value==='people' && racingRole.value ? (racingRole.value==='trainer'?'调教师':'骑手') : labels[racingKind.value]);
  const racingContent = deps.computed(() => {
    const item = racingDetail.value;
    return item?.identities?.[racingRole.value] ? {...item,...item.identities[racingRole.value]} : item;
  });
  const racingCover=deps.computed(()=>{
    const item=racingContent.value||{};
    const image=item.images?.find(image=>image.url===item.photo)||{};
    return {label:image.label||item.zh,original:image.original||item.photo,source:image.source||''};
  });
  const racingHeroFacts=deps.computed(()=>racingKind.value==='horses'
    ? (racingContent.value?.facts||[]).filter(([label])=>['生日','性别','毛色','生涯成绩'].includes(label))
    : racingContent.value?.hero_facts||[]);
  const racingProfileFacts=deps.computed(()=>(racingContent.value?.facts||[]).filter(([label,value])=>
    !racingHeroFacts.value.some(fact=>fact[0]===label && fact[1]===value)));
  const racingProfileParagraphs=deps.computed(()=>(racingContent.value?.paragraphs||[])
    .filter(section=>(section.text||section)!==racingContent.value?.description));
  const racingProfileImages=deps.computed(()=>['farms','courses'].includes(racingKind.value)
    ? racingProfileParagraphs.value.map(section=>(racingContent.value?.images||[])
      .find(image=>section.image && [image.url,image.download_url].includes(section.image))) : []);
  const racingSources=deps.computed(()=>{
    const sources=[...(racingContent.value?.sources||[])];
    if(racingKind.value==='races') {
      const replay=sources.findIndex(source=>source.label?.includes('官方') && isRaceReplay(source));
      if(replay>1)sources.splice(1,0,sources.splice(replay,1)[0]);
    }
    return sources;
  });
  const racingReplaySources=deps.computed(()=>racingKind.value==='races' ? racingSources.value.filter(isRaceReplay) : []);
  const racingAnime=deps.computed(()=>{
    const groups=new Map();
    for(const entry of racingContent.value?.anime||[]) {
      const key=entry.work_id+':'+entry.unit_id+':'+(entry.edition||'');
      if(!groups.has(key))groups.set(key,{...entry,races:[]});
      const group=groups.get(key);
      if(entry.race_id&&!group.races.some(race=>race.id===entry.race_id))group.races.push({id:entry.race_id,title:entry.race});
    }
    return [...groups.values()];
  });
  const racingCardGroups=deps.computed(()=>{
    const groups=new Map();
    for(const row of racingCard.value?.relations||[]) {
      const key=/^同父同母/.test(row.relation)?'同父同母':/^同父/.test(row.relation)?'同父':/^同母/.test(row.relation)?'同母':['子代','孙代'].includes(row.relation)?'后代':'祖先';
      if(!groups.has(key))groups.set(key,{label:key,rows:[]});groups.get(key).rows.push(row);
    }
    return [...groups.values()];
  });
  function racingPathStep(edge) {
    if(edge?.direction==='child')return '子代';
    if(edge?.direction==='parent')return {sire:'父亲',dam:'母亲'}[edge.parent_role] || '亲本';
    return '';
  }
  const racingTabs = deps.computed(() => {
    const item = racingContent.value;
    if (!item) return [];
    const tabs = racingKind.value==='races' ? [{id:'results',label:'赛果'}] : [{id:'profile',label:'资料'}];
    if (racingKind.value==='horses') {
      if (item.records?.length) tabs.push({id:'records',label:'赛绩'});
      tabs.push({id:'pedigree',label:'血统'});
    }
    if (racingKind.value==='courses') tabs.push({id:'tracks',label:'赛道'});
    if (racingKind.value==='events') tabs.unshift({id:'records',label:'历届比赛'});
    if (racingKind.value==='courses' && item.records?.length) tabs.push({id:'records',label:'相关赛事'});
    if (item.related_horses?.length && racingKind.value!=='horses' && racingKind.value!=='races') tabs.push({id:'related',label:'关联赛马娘'});
    if (racingKind.value==='people' && racingRole.value==='jockey' && item.records?.length) tabs.push({id:'records',label:'骑乘记录'});
    if (item.visits?.length) tabs.push({id:'visits',label:'见学'});
    if (item.anime?.length) tabs.push({id:'anime',label:'关联动画'});
    if (item.images?.length || ['people','farms','courses','clubs'].includes(racingKind.value)) tabs.push({id:'images',label:'图片'});
    return tabs;
  });
  function racingHref(kind,id='',values={}) {
    return deps.routes.query(deps.routes.racing(kind,id),values);
  }
  function racingIsRoute(seg) {
    return seg[0]==='database' && (Object.values(paths).filter(p=>p!=='horses').includes(seg[1]) || ['jockeys','trainers'].includes(seg[1]) || (seg[1]==='horses' && seg.length===3));
  }
  function resetRacing() { request++; cardRequest++; racingActive.value=false; racingDetail.value=null; racingCard.value=null; racingCardId.value=''; racingCardError.value=''; racingCardLoading.value=false; }
  async function loadRacingRoute() {
    finishRecordInput();
    if(returnScroll?.path!==window.location.pathname)restoreCardFocus=false;
    racingSourcesOpen.value=false;
    racingFailedCover.value='';
    cardRequest++; racingCard.value=null; racingCardId.value=''; racingCardError.value=''; racingCardLoading.value=false; racingPedigreeError.value='';
    const current = ++request, url = new URL(window.location.href), seg = url.pathname.split('/').filter(Boolean).slice(1);
    const path = seg[1], id = decodeURIComponent(seg[2]||'');
    racingTargetId.value=id;
    racingKind.value = Object.keys(paths).find(kind=>paths[kind]===path) || 'people';
    racingRole.value = url.searchParams.get('role') || (path==='trainers'?'trainer':path==='jockeys'?'jockey':'');
    racingQuery.value = url.searchParams.get('q')||'';
    racingPage.value = positivePage(url.searchParams.get('page'));
    racingFilter.value = Object.fromEntries(['country','region','grade','surface','distance','type','status','affiliation'].map(k=>[k,url.searchParams.get(k)||'']));
    racingTab.value = url.searchParams.get('tab') || defaultTab(racingKind.value);
    racingRow.value = url.searchParams.get('row')||'';
    racingPrizesOpen.value = url.searchParams.get('prizes')==='1';
    racingSummaryOpen.value = url.searchParams.get('summary')==='1';
    racingNode.value=url.searchParams.get('node')||'';
    racingHonorId.value=url.searchParams.get('honor')||'';
    racingRecordQuery.value=url.searchParams.get('rq')||'';
    racingRecordHorse.value=url.searchParams.get('horse')||'';
    racingRecordYear.value=url.searchParams.get('year')||'';
    racingRecordPlace.value=url.searchParams.get('result')||'';
    racingRecordPage.value=positivePage(url.searchParams.get('rp'));
    racingCourseOpen.value=(url.searchParams.get('groups')||'').split(',').filter(Boolean);
    racingDetail.value=null; racingList.value=[]; racingTotal.value=0; racingFilters.value={};
    racingMatches.value=[]; racingMatchesTotal.value=0;
    racingError.value=''; racingLoading.value=true; racingActive.value=true;
    try {
      Promise.resolve().then(()=>deps.loadCharacterIndexData()).catch(()=>{});
      const response = await deps.api.request('/api/catalog/racing?' + new URLSearchParams({kind:racingKind.value,...(id?{id}:{q:racingQuery.value,page:racingPage.value,...racingFilter.value}),...(racingRole.value?{role:racingRole.value}:{})}));
      const data = response.racing ? {item:response.racing} : response;
      if (current!==request) return;
      if(!id && racingKind.value==='events' && racingQuery.value) {
        const matches=await deps.api.request('/api/catalog/racing?'+new URLSearchParams({kind:'races',q:racingQuery.value,...racingFilter.value}));
        if(current!==request)return;
        racingMatches.value=matches.items||[]; racingMatchesTotal.value=matches.total||0;
      }
      if(response.card_id){
        deps.navigateTo(racingHref('races',response.race_id||'',{card:response.card_id}),true);
        return;
      }
      racingDetail.value=data.item||null; racingList.value=data.items||[]; racingTotal.value=data.total||0;
      racingPage.value=data.page||1; racingFilters.value=data.filters||{};
      if (id && !data.item) throw new Error('未找到这条资料');
      if (data.item?.roles?.length && !data.item.roles.includes(racingRole.value)) racingRole.value=data.item.roles[0];
      if (racingKind.value==='people' && racingRole.value!=='jockey') {
        racingRecordQuery.value=''; racingRecordHorse.value=''; racingRecordYear.value=''; racingRecordPlace.value=''; racingRecordPage.value=1;
      }
      const supplementaryTab = racingTab.value==='images' ||
        (racingTab.value==='anime' && ['horses','events','races'].includes(racingKind.value)) ||
        (racingTab.value==='related' && !['horses','races'].includes(racingKind.value)) ||
        (racingTab.value==='visits' && racingKind.value==='farms') ||
        (racingTab.value==='tracks' && racingKind.value==='courses') ||
        (racingTab.value==='records' && (['events','courses'].includes(racingKind.value) ||
          (racingKind.value==='people' && racingRole.value==='jockey')));
      if (data.item && !supplementaryTab && !racingTabs.value.some(tab=>tab.id===racingTab.value)) racingTab.value=defaultTab(racingKind.value);
      if(racingKind.value!=='horses' || racingTab.value!=='profile' || !data.item?.honors?.some(honor=>honor.id===racingHonorId.value))racingHonorId.value='';
      racingRecordPage.value=Math.min(racingRecordPage.value,racingRecordCount.value);
      const card = url.searchParams.get('card');
      if (card && await racingLoadCard(card)===false) return;
    } catch (error) { if(current===request) racingError.value='资料暂时无法载入。'; }
    finally { if(current===request) { racingLoading.value=false; if(!racingError.value && (racingRow.value || racingHonorId.value || restoreCardFocus)) racingRestoreLocation(); } }
  }
  const racingPath = deps.computed(() => racingHref(racingKind.value,racingDetail.value?.id,{
    role:racingRole.value,tab:racingDetail.value && racingTab.value!==defaultTab(racingKind.value)?racingTab.value:'',
    q:racingDetail.value?'':racingQuery.value,page:racingDetail.value?'':racingPage.value,
    ...(!racingDetail.value?racingFilter.value:{}),row:racingRow.value,card:racingCardId.value,node:racingNode.value,honor:racingHonorId.value,prizes:racingPrizesOpen.value?'1':'',
    ...(racingDetail.value?{rq:racingRecordQuery.value,horse:racingRecordHorse.value,year:racingRecordYear.value,result:racingRecordPlace.value,rp:racingRecordPage.value}:{}),
    summary:racingKind.value==='horses' && racingSummaryOpen.value?'1':'',
    groups:racingKind.value==='courses' && racingTab.value==='records'?racingCourseOpen.value.join(','):'',
  }));
  function racingLink(event,href) {
    if (event && (event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button)) return;
    event?.preventDefault(); deps.navigateTo(href);
  }
  function racingSetTab(tab) { finishRecordInput(); racingTab.value=tab; if(tab!=='profile')racingHonorId.value=''; deps.pushUrl(); }
  function racingFactHref(label) {
    const links=racingContent.value?.links||{};
    if(label==='赛事' && racingContent.value?.event_id)return racingHref('events',racingContent.value.event_id);
    if(label==='对应比赛' && links.edition)return racingHref('races',links.edition);
    if(label==='赛马场' && racingContent.value?.course_id)return racingHref('courses',racingContent.value.course_id);
    if(label==='调教师' && links.trainer)return racingHref('people',links.trainer,{role:'trainer'});
    if(label==='生产者' && links.farm)return racingHref('farms',links.farm);
    if(label==='俱乐部' && links.club)return racingHref('clubs',links.club);
    return '';
  }
  function racingSetRole(role) {
    if (role===racingRole.value) return;
    finishRecordInput();
    racingRole.value=role;
    if (role!=='jockey') { racingRecordQuery.value=''; racingRecordHorse.value=''; racingRecordYear.value=''; racingRecordPlace.value=''; racingRecordPage.value=1; }
    if (!racingTabs.value.some(t=>t.id===racingTab.value)) racingTab.value='profile';
    deps.pushUrl();
  }
  function racingToggleRow(id) { finishRecordInput(); racingRow.value=racingRow.value===id?'':id; deps.pushUrl(); }
  function racingTogglePrizes() { finishRecordInput(); racingPrizesOpen.value=!racingPrizesOpen.value; deps.pushUrl(); }
  function racingToggleSummary() { finishRecordInput(); racingSummaryOpen.value=!racingSummaryOpen.value; deps.pushUrl(); }
  async function racingLoadCard(id) {
    const current=++cardRequest, pageRequest=request;
    const isCurrent=()=>current===cardRequest && pageRequest===request && racingActive.value;
    racingCardId.value=id; racingCard.value=null; racingCardError.value=''; racingCardLoading.value=true;
    try {
      const data=await deps.api.request('/api/catalog/racing?'+new URLSearchParams({kind:'cards',id}));
      if (!isCurrent()) return false;
      if(data?.prototype_id) {
        deps.navigateTo(racingHref('horses',data.prototype_id),true);
        return false;
      }
      if(!data?.item?.id)throw new Error('Missing horse card');
      racingCard.value=data.item;
      return true;
    } catch {
      if(!isCurrent())return false;
      racingCardError.value='马匹资料加载失败';
      return true;
    } finally { if(isCurrent())racingCardLoading.value=false; }
  }
  async function racingOpenCard(id, followRelation=false) {
    finishRecordInput();
    const replacing=Boolean(racingCardId.value);
    const following=replacing && followRelation && racingCardId.value!==id;
    const history=window.history;
    const depth=history?.state?.racingCardDepth || (history?.state?.racingCardEntry ? 1 : 0);
    if(!replacing) {
      returnFocus=document.activeElement;
      returnScroll={x:window.scrollX,y:window.scrollY,path:window.location.pathname};
      returnFocusTarget={row:returnFocus?.closest?.('tr[id]')?.id||'',text:returnFocus?.textContent?.trim()||''};
    }
    const pending=racingLoadCard(id);
    deps.pushUrl(replacing && !following);
    if ((!replacing || (following && depth)) && history?.replaceState) {
      history.replaceState({...history.state,racingCardEntry:true,racingCardDepth:replacing ? depth+1 : 1},'',window.location.href);
    }
    Vue.nextTick(()=>document.querySelector('.racing-sheet .sheet-close')?.focus({preventScroll:true}));
    return pending;
  }
  let returnFocus=null, returnFocusTarget=null, returnScroll=null, restoreCardFocus=false;
  function racingCloseCard() {
    const depth=window.history?.state?.racingCardDepth || (window.history?.state?.racingCardEntry ? 1 : 0);
    cardRequest++; racingCard.value=null; racingCardId.value=''; racingCardError.value=''; racingCardLoading.value=false;
    if(depth) {
      restoreCardFocus=true;
      if(depth===1)window.history.back();
      else window.history.go(-depth);
    }
    else { deps.pushUrl(true); Vue.nextTick(()=>{
      if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
      if(returnScroll?.path===window.location.pathname)window.scrollTo({left:returnScroll.x,top:returnScroll.y,behavior:'instant'});
    }); }
  }
  function racingClearSearch(){racingQuery.value='';racingFilter.value={};racingSearch();}
  function racingClearRecords(){racingRecordQuery.value='';racingRecordHorse.value='';racingRecordYear.value='';racingRecordPlace.value='';racingRecordSearch();}
  function racingSearch(page=1) {
    deps.navigateTo(racingHref(racingKind.value,'',{q:racingQuery.value,page,role:racingRole.value,...racingFilter.value}));
  }
  const racingPageCount=deps.computed(()=>Math.max(1,Math.ceil(racingTotal.value/30)));
  const racingPages=deps.computed(()=>deps.pagerList(racingPage.value,racingPageCount.value));
  const racingNumber = (value,missing='—') => value===null||value===undefined||value===''?missing:Number(value).toLocaleString('zh-CN',{maximumFractionDigits:3});
  const racingResultMissing = row => row.started===false || ['取消','除外','竞走除外','出走取消','未出赛','退赛'].includes(row.place) ? '—' : '暂缺';
  const racingCardParents = deps.computed(() => ['父亲','母亲'].map(label =>
    racingCard.value?.parents.find(parent=>parent.label===label) || {label}));
  const racingOriginalNames = item => [...new Set([item.ja,item.en].filter(name=>name && name!==item.zh))].join(' · ');
  function racingDirectoryMeta(item) {
    const grade=item.grade ? (item.grade_label ? item.grade_label+'：' : '')+item.grade : '';
    const names=item.related_names||[];
    const related=names.length ? '关联原型：'+names.slice(0,3).join('、')+(names.length>3?'等':'') : '';
    const fields={
      events:[item.country,grade,item.surface,item.distance ? racingNumber(item.distance)+' 米' : '',item.description],
      people:[item.affiliation,item.status,related],
      farms:[item.country,item.region,item.function,item.status,item.description],
      clubs:[item.type,item.description],
      courses:[item.country,item.region,item.status,item.description],
    };
    return (fields[racingKind.value]||[item.date,item.country,item.grade,item.course_name,item.description]).filter(Boolean).join(' · ');
  }
  function racingMoney(value,currency='JPY',unit=10000,missing='—') {
    if(value===null||value===undefined||value==='')return missing;
    const labels={JPY:'日元',USD:'美元',EUR:'欧元',GBP:'英镑',HKD:'港元',AUD:'澳元',NZD:'新西兰元',CAD:'加元',FRF:'法国法郎',DEM:'德国马克',AED:'阿联酋迪拉姆',SAR:'沙特里亚尔'};
    const amount=Number(value)*(unit||1);
    return currency==='JPY' && amount>=10000?racingNumber(amount/10000)+' 万日元':racingNumber(amount)+' '+(labels[currency]||currency||'');
  }
  const racingRecordOptions=deps.computed(()=>({
    year:[...new Set((racingContent.value?.records||[]).map(row=>(row.date||'').slice(0,4)).filter(Boolean))].sort().reverse(),
    horse:[...new Map((racingContent.value?.records||[]).filter(row=>row.horse_id).map(row=>[row.horse_id,{value:row.horse_id,label:row.horse}])).values()],
    result:[...new Set((racingContent.value?.records||[]).map(row=>String(row.place ?? '').trim()).filter(value=>value && !['-','—'].includes(value)))].sort((a,b)=>{
      const an=/^\d+$/.test(a),bn=/^\d+$/.test(b);
      return an && bn ? Number(a)-Number(b) : an ? -1 : bn ? 1 : a.localeCompare(b,'zh-Hans');
    }).map(value=>({value,label:/^\d+$/.test(value)?`第 ${value} 名`:value})),
  }));
  const racingRecordFiltered=deps.computed(()=>(racingContent.value?.records||[]).filter(row=>
    (!searchText(racingRecordQuery.value) || (window.UmaSearch?.includes
      ? window.UmaSearch.includes([row.race,row.event_name,row.horse,row.winner,row.course,row.jockey].map(searchText),searchText(racingRecordQuery.value))
      : searchText([row.race,row.event_name,row.horse,row.winner,row.course,row.jockey].join(' ')).includes(searchText(racingRecordQuery.value)))) &&
    (!racingRecordHorse.value || row.horse_id===racingRecordHorse.value) &&
    (!racingRecordYear.value || (row.date||'').startsWith(racingRecordYear.value)) &&
    (!racingRecordPlace.value || String(row.place ?? '').trim()===racingRecordPlace.value)));
  const racingRecordCount=deps.computed(()=>Math.max(1,Math.ceil(racingRecordFiltered.value.length/30)));
  const racingRecords=deps.computed(()=>racingRecordFiltered.value.slice((racingRecordPage.value-1)*30,racingRecordPage.value*30));
  const racingRecordPages=deps.computed(()=>deps.pagerList(racingRecordPage.value,racingRecordCount.value));
  function racingRecordSearch(page=1){finishRecordInput();racingRecordPage.value=Math.min(positivePage(page),racingRecordCount.value);deps.pushUrl();}
  function racingRecordInput(){
    racingRecordPage.value=1;
    deps.pushUrl(recordInputActive);
    recordInputActive=true;
  }
  const racingCourseGroups=deps.computed(()=>{
    const groups=new Map();
    const totals=new Map();
    for(const row of racingRecordFiltered.value) if(row.event_id) totals.set(row.event_id,(totals.get(row.event_id)||0)+1);
    for(const row of racingRecords.value) {
      if(!row.event_id) continue;
      if(!groups.has(row.event_id)) groups.set(row.event_id,{id:row.event_id,title:row.event_name||row.race,total:totals.get(row.event_id),rows:[]});
      groups.get(row.event_id).rows.push(row);
    }
    for(const group of groups.values()) group.rows.sort((a,b)=>(b.date||'').localeCompare(a.date||''));
    return [...groups.values()].sort((a,b)=>(b.rows[0]?.date||'').localeCompare(a.rows[0]?.date||''));
  });
  const racingCourseSingles=deps.computed(()=>racingRecords.value.filter(row=>!row.event_id).slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')));
  const racingCourseGroupOpen=id=>racingCourseOpen.value.includes(id);
  function racingToggleCourseGroup(id){finishRecordInput();racingCourseOpen.value=racingCourseGroupOpen(id)?racingCourseOpen.value.filter(value=>value!==id):[...racingCourseOpen.value,id];deps.pushUrl();}
  const racingRecordHref=row=>racingHref('races',row.id||row.race_id,row.row_id?{row:String(row.row_id)}:{});
  const racingResultDetails=deps.computed(()=>{
    const result=racingKind.value==='races'?racingContent.value:null;
    return Object.fromEntries((result?.entrants||[]).map(row=>{
      const labels={
        frame:result.country==='日本'?'框号':'档位',
        number:'马号',
        weight:row.weight_unit==='lb'?'负重（磅）':'负重（公斤）',
        sex_age:'性龄',passing:'通过顺序',last_3f:'末段用时（秒）',
        bodyweight:row.bodyweight_unit==='lb'?'马体重（磅）':'马体重（公斤）',
        trainer_name:'调教师',result_note:'结果说明'
      };
      const fields=Object.entries(labels).filter(([key])=>row[key]!=null && !['','-','—'].includes(row[key]));
      if(row.odds_format==='fractional' && row.odds_fractional)fields.unshift(['odds_fractional','赔率制式']);
      return [row.row_id,fields];
    }));
  });
  function racingRestoreLocation(){
    Vue.nextTick(()=>{
      if(racingCardId.value)document.querySelector('.racing-sheet .sheet-close')?.focus({preventScroll:true});
      else if(racingRow.value && !restoreCardFocus)document.getElementById('race-row-'+racingRow.value)?.scrollIntoView({block:'center'});
      else if(racingHonorId.value){
        const id=racingHonorId.value, element=document.getElementById('honor-'+id);
        if(element){
          element.open=true;
          window.requestAnimationFrame(()=>{
            if(racingHonorId.value===id && element.isConnected!==false)element.scrollIntoView({block:'center'});
          });
        }
      }
      if(restoreCardFocus && !racingCardId.value && returnFocusTarget?.text && returnScroll?.path===window.location.pathname) {
        const root=(returnFocusTarget.row && document.getElementById(returnFocusTarget.row))||document;
        const target=[...root.querySelectorAll('button')].find(button=>button.textContent.trim()===returnFocusTarget.text);
        if(target) {
          target.focus({preventScroll:true});
          if(returnScroll)window.scrollTo({left:returnScroll.x,top:returnScroll.y,behavior:'instant'});
          restoreCardFocus=false;
        }
      }
    });
  }
  function racingHonor(id) {
    racingHonorId.value=id;
    racingSetTab('profile');
    Vue.nextTick(()=>{ const element=document.getElementById('honor-'+id); if(element){element.open=true;element.scrollIntoView({block:'center',behavior:'smooth'});} });
  }
  async function loadRacingPedigree() {
    racingPedigreeError.value='';
    const cid=racingDetail.value?.cid;
    if(!cid)return;
    if(deps.pedigreeStatus.value!=='ready')await deps.loadPedigreeData();
    await Vue.nextTick();
    if(!racingActive.value || racingTab.value!=='pedigree' || racingDetail.value?.cid!==cid || deps.pedigreeStatus.value!=='ready')return;
    const box=document.getElementById('racing-pedigree');
    if(!box)return;
    if(typeof window.renderBloodGraphInDetail!=='function'){racingPedigreeError.value='血统资料加载失败';return;}
    box.replaceChildren();
    window.renderBloodGraphInDetail(box,cid,{selected:racingNode.value});
    box.querySelector('iframe')?.classList.add('racing-pedigree');
  }
  return {
    racingFailedCover,racingHeroFacts,racingProfileFacts,racingProfileParagraphs,racingProfileImages,racingMatches,racingMatchesTotal,racingSources,racingReplaySources,racingDirectoryMeta,racingOriginalNames,racingCardId,racingCardError,racingCardLoading,racingPedigreeError,
    racingFiltered,racingRecordsFiltered,racingSectionLabel,racingClearSearch,racingClearRecords,
    racingSourcesOpen,racingSummaryOpen,racingToggleSummary,racingPrizesOpen,racingTogglePrizes,
    racingActive,racingKind,racingDetail,racingTargetId,racingContent,racingCover,racingAnime,racingList,racingTotal,
    racingPage,racingPageCount,racingPages,racingQuery,racingTab,racingRole,racingRow,racingCard,racingCardGroups,
    racingError,racingLoading,racingFilters,racingFilter,racingLabel,racingTabs,racingPath,racingHref,
    racingIsRoute,loadRacingRoute,resetRacing,racingLink,racingSetTab,racingFactHref,racingSetRole,
    racingToggleRow,racingResultDetails,racingResultMissing,racingCardParents,racingOpenCard,racingCloseCard,racingSearch,racingNumber,racingMoney,racingHonor,loadRacingPedigree,
    racingRecordQuery,racingRecordHorse,racingRecordYear,racingRecordPlace,racingRecordPage,racingRecordOptions,
    racingRecordFiltered,racingRecordCount,racingRecords,racingRecordPages,racingRecordSearch,racingRecordInput,
    racingRecordFinishInput:finishRecordInput,
    racingCourseGroups,racingCourseSingles,racingCourseGroupOpen,racingToggleCourseGroup,racingRecordHref,racingRestoreLocation,racingPathStep,
    start(){
    window.addEventListener('keydown',event=>{if(event.key==='Escape' && racingCardId.value)racingCloseCard();});
    window.addEventListener('message',event=>{
      const frame=document.querySelector('.racing-pedigree');
      if(!racingActive.value || event.origin!==window.location.origin || event.source!==frame?.contentWindow || event.data?.sample!==racingDetail.value?.cid) return;
      if(event.data.type==='uma-pedigree-selection' && racingNode.value!==String(event.data.node||'')){
        racingNode.value=String(event.data.node||'');deps.pushUrl();
      }
    });
  }};
}
