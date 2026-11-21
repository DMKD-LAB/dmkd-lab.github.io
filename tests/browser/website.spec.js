import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';

const base='http://127.0.0.1:5175';
const connected='http://127.0.0.1:5174';
const uid='11111111-1111-4111-8111-111111111111';
const png=readFileSync(new URL('../../logo.png',import.meta.url));
const account={id:uid,aud:'authenticated',role:'authenticated',email:'tester@example.com',email_confirmed_at:new Date().toISOString(),app_metadata:{provider:'email',providers:['email']},user_metadata:{},identities:[],created_at:new Date().toISOString()};
const token=()=>`${Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url')}.${Buffer.from(JSON.stringify({sub:uid,role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')}.test-signature`;

async function mockBackend(page,{approved=true,admin=false,failSave=false,failUpload=false}={}){
  const state={profile:null,photos:[],uploads:0,removed:0,signup:0,recovery:0,passwordUpdates:0,changes:[],accounts:[
    {user_id:uid,email:account.email,full_name:'Test Administrator',email_verified:true,role:admin?'admin':'member',status:approved?'approved':'pending'},
    {user_id:'22222222-2222-4222-8222-222222222222',email:'new@example.com',full_name:null,email_verified:true,role:'member',status:'pending'},
    {user_id:'33333333-3333-4333-8333-333333333333',email:'unverified@example.com',full_name:null,email_verified:false,role:'member',status:'pending'},
  ]};
  await page.route('https://test-project.supabase.co/**',async route=>{
    const req=route.request(), url=new URL(req.url()), path=url.pathname, method=req.method();
    const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(path.endsWith('/auth/v1/token'))return json({access_token:token(),refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,user:account});
    if(path.endsWith('/auth/v1/user')){if(method==='PUT')state.passwordUpdates++;return json(account);}
    if(path.endsWith('/auth/v1/logout'))return route.fulfill({status:204});
    if(path.endsWith('/auth/v1/signup')){state.signup++;return json({user:account,session:null});}
    if(path.endsWith('/auth/v1/recover')){state.recovery++;return json({});}
    if(path.endsWith('/rest/v1/rpc/current_membership'))return json(state.accounts[0]);
    if(path.endsWith('/rest/v1/rpc/list_memberships')){
      if(state.accounts[0].role!=='admin')return json({message:'Administrator access required.'},403);
      const search=req.postDataJSON().p_search.toLowerCase(),members=state.accounts.filter(a=>(a.email+' '+a.full_name).toLowerCase().includes(search));
      return json({members,total:members.length});
    }
    if(path.endsWith('/rest/v1/rpc/set_membership')){
      const body=req.postDataJSON(),target=state.accounts.find(a=>a.user_id===body.p_user_id);
      if(target.role==='admin'&&(body.p_role!=='admin'||body.p_status!=='approved')&&state.accounts.filter(a=>a.role==='admin'&&a.status==='approved').length===1)return json({message:'Keep at least one approved administrator. Promote another member first.'},400);
      state.changes.push(body);target.role=body.p_role;target.status=body.p_status;return json(target);
    }
    if(path.endsWith('/rest/v1/profiles')){
      if(method==='POST'){
        if(failSave)return json({message:'Profile could not be saved. Please try again.',code:'TEST'},500);
        state.profile=req.postDataJSON();return json(state.profile,201);
      }
      if(url.searchParams.has('id'))return json(state.profile);
      return json(state.profile?.published?[state.profile]:[]);
    }
    if(path.endsWith('/rest/v1/gallery_photos')){
      if(method==='POST'){const photo={...req.postDataJSON(),id:'gallery-1',created_at:new Date().toISOString()};state.photos.push(photo);return json(photo,201);}
      if(method==='DELETE'){state.photos=[];return json([{id:'gallery-1'}]);}
      return json(state.photos);
    }
    if(path.includes('/storage/v1/object/public/'))return route.fulfill({contentType:'image/png',body:png});
    if(path.includes('/storage/v1/object/')){
      if(method==='POST'){if(failUpload)return json({statusCode:'403',error:'Unauthorized',message:'Upload denied'},403);state.uploads++;return json({Key:path.split('/object/')[1]},200);}
      if(method==='DELETE'){state.removed++;return json([]);}
    }
    return json({message:'Unexpected test request: '+method+' '+path},500);
  });
  return state;
}
async function login(page){
  await page.goto(connected);
  await page.locator('.member-access').click();
  await page.getByLabel('Email',{exact:true}).fill('tester@example.com');
  await page.getByLabel('Password',{exact:true}).fill('test-password-123');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
}

test('public desktop page has six destinations and an honest unconfigured login',async({page})=>{
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(base);
  await expect(page.getByRole('heading',{name:'From data. To discovery.'})).toBeVisible();
  await expect(page.locator('#main-nav a')).toHaveCount(6);
  await expect(page.locator('.member-card')).toHaveCount(0);
  await expect(page.locator('#member-list')).toHaveCount(0);
  await page.screenshot({path:'test-results/home-desktop.png',fullPage:true});
  await page.locator('.member-access').click();
  await expect(page.getByRole('button',{name:'Member access coming soon'})).toBeDisabled();
  await page.keyboard.press('Escape');await expect(page.locator('#member-dialog')).not.toBeVisible();
  expect(errors).toEqual([]);
});

test('home photos can be selected and paused, including reduced-motion navigation',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto(base);
  await expect(page.getByRole('button',{name:'Play background slideshow'})).toBeVisible();
  await expect(page.locator('.hero-slide.active img')).toHaveAttribute('src','/images/hero/background_1.webp');
  for(const [name,asset] of [['blue waves','background_2'],['Earth at night','background_1']]){
    await page.getByRole('button',{name:`Show ${name} background`,exact:true}).click();
    await expect(page.locator('.hero-slide.active img')).toHaveAttribute('src',`/images/hero/${asset}.webp`);
    await expect.poll(()=>page.locator('.hero-slide.active img').evaluate(img=>img.complete&&img.naturalWidth>0)).toBeTruthy();
  }
  await page.getByRole('button',{name:'Play background slideshow'}).click();
  await expect(page.getByRole('button',{name:'Pause background slideshow'})).toBeVisible();
  await page.getByRole('button',{name:'Pause background slideshow'}).click();
  await page.locator('#main-nav a[href="/news/"]').click();
  await page.locator('#main-nav a[href="/"]').click();
  await page.getByRole('button',{name:'Show blue waves background'}).click();
  await expect(page.locator('.hero-slide-caption')).toContainText('02 / 02');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.screenshot({path:'test-results/home-banner-mobile.png',fullPage:true});
});

test('news imports all dated stories and photos, with sorting and accessible enlargement',async({page})=>{
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(base+'/news/');
  await expect(page.getByRole('heading',{name:'News',exact:true})).toBeVisible();
  await expect(page.locator('a[href*="researchwho.com"]')).toHaveCount(0);
  await expect(page.locator('.news-card')).toHaveCount(12);
  const dates=await page.locator('.news-card time').evaluateAll(nodes=>nodes.map(n=>n.dateTime));
  expect(dates).toEqual([...dates].sort());
  expect(dates[0]).toBe('2024-07-22');expect(dates.at(-1)).toBe('2026-08-14');
  expect(dates.filter(date=>date==='2025-11-29')).toHaveLength(2);
  for(const photo of await page.locator('.news-image-button img').all()){
    await photo.scrollIntoViewIfNeeded();
    await expect.poll(()=>photo.evaluate(img=>img.complete&&img.naturalWidth>0)).toBeTruthy();
  }
  await page.getByRole('combobox',{name:'News reading order'}).selectOption('newest');
  await expect(page.locator('.news-card time').first()).toHaveAttribute('datetime','2026-08-14');
  await page.getByRole('combobox',{name:'News reading order'}).selectOption('oldest');
  await page.locator('.news-image-button').first().click();
  await expect(page.getByRole('dialog',{name:'Welcoming a new M.S. student'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.news-photo-modal')).toHaveCount(0);
  await expect(page.locator('.news-image-button').first()).toBeFocused();
  await page.evaluate(()=>scrollTo(0,0));
  await page.screenshot({path:'test-results/news-desktop.png'});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.screenshot({path:'test-results/news-mobile.png',fullPage:true});
});

test('each destination has its own page with direct links, reload, and browser history',async({page})=>{
  await page.goto(base);
  await page.locator('#main-nav a[href="/members/"]').click();
  await expect(page).toHaveURL(base+'/members/');
  await expect(page.locator('main')).toHaveAttribute('data-page','members');
  await expect(page.locator('#member-list .member-group')).toHaveCount(4);
  await expect(page.locator('#research')).toHaveCount(0);
  await expect(page.locator('#main-nav a[aria-current="page"]')).toHaveText('Members');
  await page.reload();await expect(page.locator('#member-list .member-group')).toHaveCount(4);
  await page.locator('#main-nav a[href="/research/"]').click();
  await expect(page.locator('#research')).toBeVisible();await expect(page.locator('#member-list')).toHaveCount(0);
  await page.goBack();await expect(page.locator('main')).toHaveAttribute('data-page','members');
  await page.goForward();await expect(page.locator('main')).toHaveAttribute('data-page','research');
  for(const route of ['publications','news','apply']){
    await page.goto(base+'/'+route+'/');await expect(page.locator('main')).toHaveAttribute('data-page',route);
    await expect(page.locator('h1')).toBeVisible();
  }
  await expect(page.locator('iframe[title*="Google Maps"]')).toHaveAttribute('src',/output=embed/);
  await page.goto(base+'/#members');await expect(page).toHaveURL(base+'/members/');
  await page.screenshot({path:'test-results/members-desktop.png',fullPage:true});
  await page.goto(base+'/#contact');await expect(page).toHaveURL(base+'/apply/#contact');
  await expect(page.locator('#contact')).toBeVisible();
  await page.goto(base+'/unknown/');await expect(page.getByRole('heading',{name:'This page is still undiscovered.'})).toBeVisible();
});

test('public pages load their own banners on desktop and mobile',async({page})=>{
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900});
    for(const [route,image] of [['research','background_2'],['publications','background5'],['news','background5'],['members','background4'],['apply','background3']]){
      await page.goto(`${base}/${route}/`);
      const banner=page.locator('.masthead-photo');
      await expect(banner).toHaveAttribute('src',`/images/hero/${image}.webp`);
      await expect.poll(()=>banner.evaluate(img=>img.complete&&img.naturalWidth>0)).toBeTruthy();
      await expect(page.locator('h1')).toBeVisible();
      const layout=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('#main *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,5).map(el=>({tag:el.tagName,class:el.className,text:el.textContent.slice(0,100)}))}));
      expect(layout.scrollWidth,`${route} at ${width}px: ${JSON.stringify(layout.overflow)}`).toBeLessThanOrEqual(layout.width);
      await page.screenshot({path:`test-results/${route}-banner-${width}.png`});
    }
  }
});

test('phone, tablet, and desktop layouts fit with working program filters and navigation',async({page})=>{
  for(const width of [360,390,768,1024,1920]){
    await page.setViewportSize({width,height:900});await page.goto(base);
    await expect(page.locator('h1')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
    if(width<901){await page.getByRole('button',{name:'Open navigation'}).click();await page.locator('#main-nav').getByRole('link',{name:'Members',exact:true}).click();await expect(page.locator('#main-nav')).not.toBeVisible();}
    else await page.locator('#main-nav').getByRole('link',{name:'Members',exact:true}).click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
    await expect(page.locator('[data-program="bsms"], [data-member-group="bsms"]')).toHaveCount(0);
    await page.getByRole('button',{name:'M.S.',exact:true}).click();
    await expect(page.locator('#member-list .member-group')).toHaveCount(1);
    await expect(page.locator('#member-list')).toContainText('M.S. Students');
    await page.getByRole('button',{name:'All members',exact:true}).click();
    await expect(page.locator('#member-list .member-group')).toHaveCount(4);
  }
  await page.setViewportSize({width:390,height:844});await page.goto(base);
  await page.screenshot({path:'test-results/home-mobile.png',fullPage:true});
});

test('approved member publishes a photo, program, keywords, social icons and public email, then unpublishes',async({page})=>{
  const state=await mockBackend(page);const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await login(page);await expect(page.getByLabel('Full name')).toBeVisible();
  await page.getByLabel('Full name').fill('Test Researcher');
  await expect(page.getByRole('combobox',{name:'Position / program',exact:true}).locator('option[value="bsms"]')).toHaveCount(0);
  await page.getByRole('combobox',{name:'Position / program',exact:true}).selectOption('ms');
  await page.getByRole('button',{name:'Machine Learning',exact:true}).click();
  await page.getByLabel('Custom research interest').fill('Graph Mining');await page.getByRole('button',{name:'Add',exact:true}).click();
  await page.getByLabel('LinkedIn URL').fill('https://www.linkedin.com/in/test-researcher');
  await page.getByLabel('Google Scholar URL').fill('https://scholar.google.com/citations?user=test');
  await page.getByLabel('GitHub URL').fill('https://github.com/test-researcher');
  await page.getByLabel('Public email (optional)').fill('public@example.com');
  await page.locator('input[name="avatar"]').setInputFiles({name:'portrait.png',mimeType:'image/png',buffer:png});
  await expect(page.locator('#profile-preview-card img[alt="Your selected profile photo"]')).toBeVisible();
  await page.getByLabel('Publish my profile on the lab website').check();
  await page.getByRole('button',{name:'Save profile',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Your profile is now published.'})).toBeVisible();
  expect(state.uploads).toBe(1);expect(state.profile.program).toBe('ms');expect(state.profile.interests).toEqual(['Machine Learning','Graph Mining']);
  await page.getByRole('button',{name:'Close member area'}).click();
  await page.locator('#main-nav').getByRole('link',{name:'Members',exact:true}).click();
  const card=page.locator('#member-list .member-card').filter({hasText:'Test Researcher'});
  await expect(card).toHaveCount(1);await expect(card).toContainText('Test Researcher');
  await expect(card.locator('.social-links a')).toHaveCount(3);
  await expect(card.getByRole('link',{name:'public@example.com'})).toHaveAttribute('href','mailto:public@example.com');
  await expect(card).not.toContainText('tester@example.com');
  await card.screenshot({path:'test-results/member-icons.png'});
  await page.locator('.member-access').click();await page.getByLabel('Publish my profile on the lab website').uncheck();
  await page.getByRole('button',{name:'Save profile',exact:true}).click();
  await expect(page.locator('#toast')).toContainText('saved as a draft');
  await page.getByRole('button',{name:'Close member area'}).click();await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
});

for(const category of [
  {value:'faculty', name:'Test Professor', filter:'Faculty', label:'Professor'},
  {value:'alumni', name:'Test Alumnus', filter:'Alumni', label:'Alumni'},
]) test(`${category.filter} profiles publish, persist and filter separately from student programs`,async({page})=>{
  const state=await mockBackend(page);
  await login(page);
  const position=page.getByRole('combobox',{name:'Position / program',exact:true});
  await expect(position).toHaveValue('ms');
  await page.getByLabel('Full name').fill(category.name);
  await position.selectOption(category.value);
  await page.getByLabel('Publish my profile on the lab website').check();
  await page.getByRole('button',{name:'Save profile',exact:true}).click();
  await expect(page.locator('#toast')).toContainText('Your profile is now published.');
  expect(state.profile.program).toBe(category.value);
  await page.getByRole('button',{name:'Close member area'}).click();
  await page.locator('#main-nav').getByRole('link',{name:'Members',exact:true}).click();
  await page.reload();
  const group=page.locator(`[data-member-group="${category.value}"]`);
  const card=group.locator('.member-card').filter({hasText:category.name});
  await expect(card).toContainText(category.name);
  await expect(card.locator('.member-details .small-label')).toHaveText(category.label);
  await page.getByRole('button',{name:category.filter,exact:true}).click();
  await expect(page.locator('.member-group')).toHaveCount(1);
  await page.getByRole('button',{name:'M.S.',exact:true}).click();
  await expect(page.locator('#member-list .member-card')).toHaveCount(0);
  await page.goto(connected+'/apply/');
  await expect(page.locator('.apply-programs h3')).toHaveText(['Master’s research','Undergraduate research']);
  await expect(page.locator('.apply-programs')).not.toContainText(category.filter);
});

test('imported bibliography preserves 85 entries, statuses and links with combined filters',async({page})=>{
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(base+'/publications/');
  await expect(page.locator('a[href*="researchwho.com"]')).toHaveCount(0);
  await expect(page.locator('.publication-row')).toHaveCount(85);
  await expect(page.locator('#paper-object-748')).toContainText('Accepted, Production');
  await expect(page.locator('#paper-object-721')).toContainText('Submitted');
  await expect(page.locator('#conference-object-31')).toContainText('Geometric Shape Recognition');
  await expect(page.locator('#paper-object-722').getByRole('link',{name:/^DOI:/})).toHaveAttribute('href','https://doi.org/10.3390/app16104812');
  await page.screenshot({path:'test-results/publications-import-desktop.png'});
  await page.getByRole('button',{name:'Conferences 25',exact:true}).click();
  await expect(page.locator('.publication-row')).toHaveCount(25);
  await page.getByRole('combobox',{name:'Filter publications by year'}).selectOption('2025');
  await expect(page.locator('.publication-row')).toHaveCount(10);
  await page.getByRole('searchbox',{name:'Search publications'}).fill('KoBERT');
  await expect(page.locator('.publication-row')).toHaveCount(1);
  await expect(page.locator('#publication-count')).toContainText('1 of 85');
  await page.getByRole('searchbox',{name:'Search publications'}).fill('no-such-paper-123');
  await expect(page.getByRole('heading',{name:'No matching publications'})).toBeVisible();
  await page.getByRole('searchbox',{name:'Search publications'}).fill('');
  await page.getByRole('combobox',{name:'Filter publications by year'}).selectOption('all');
  await page.getByRole('button',{name:'Journals 60',exact:true}).click();
  await expect(page.locator('.publication-row')).toHaveCount(60);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.screenshot({path:'test-results/publications-import-mobile.png'});
});

test('imported professor and four alumni retain their portraits without retired service links',async({page})=>{
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(base+'/members/');
  await expect(page.locator('#member-list .member-card')).toHaveCount(5);
  const professor=page.locator('[data-member-group="faculty"] .member-card');
  await expect(professor).toContainText('Jehyeok Rew');
  await expect(professor).toContainText('Machine Learning');
  await expect(page.locator('a[href*="researchwho.com"]')).toHaveCount(0);
  await expect(page.locator('#member-list .member-profile-link')).toHaveCount(0);
  for(const photo of await page.locator('#member-list .member-photo img').all()){
    await photo.scrollIntoViewIfNeeded();
    await expect(photo).toHaveAttribute('src',/^\/images\/members\//);
    await expect.poll(()=>photo.evaluate(img=>img.complete&&img.naturalWidth>0)).toBeTruthy();
  }
  await professor.scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/faculty-import-desktop.png'});
  await page.getByRole('button',{name:'Alumni',exact:true}).click();
  await expect(page.locator('.member-group')).toHaveCount(1);
  await expect(page.locator('#member-list .member-card h3')).toHaveText(['Kabeen Kim','Minhye Lee','Goeun Lee','Serim Park']);
  await expect(page.getByRole('img',{name:'Profile placeholder',exact:true})).toHaveCount(1);
  await page.locator('.member-group').scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/alumni-import-desktop.png'});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.screenshot({path:'test-results/alumni-import-mobile.png'});
  await page.getByRole('button',{name:'Faculty',exact:true}).click();
  await expect(professor).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});

test('faculty, students and alumni share card and portrait sizes at every breakpoint',async({page})=>{
  const state=await mockBackend(page);
  state.profile={id:uid,full_name:'Test Researcher',program:'undergraduate',published:true,avatar_path:'test/portrait.png',
    interests:['Computer Vision','3D vision','VLA','VLM','LLM','NLP'],public_email:'researcher@example.com',
    linkedin_url:'https://www.linkedin.com/in/test-researcher',scholar_url:'https://scholar.google.com/citations?user=test',github_url:'https://github.com/test-researcher'};
  await page.goto(connected+'/members/');
  const cards=page.locator('#member-list .member-card');
  await expect(cards).toHaveCount(6);
  await page.evaluate(()=>document.fonts.ready);
  for(const width of [1440,1024,768,390,360]){
    await page.setViewportSize({width,height:1000});
    const sizes=await cards.evaluateAll(nodes=>nodes.map(card=>{
      const bounds=card.getBoundingClientRect(),photo=card.querySelector('.member-photo').getBoundingClientRect(),details=card.querySelector('.member-details');
      return {width:bounds.width,height:bounds.height,photoWidth:photo.width,photoHeight:photo.height,clipped:details.scrollHeight>details.clientHeight||details.scrollWidth>details.clientWidth};
    }));
    for(const size of sizes){
      for(const key of ['width','height','photoWidth','photoHeight'])expect(Math.abs(size[key]-sizes[0][key]),`${width}px: equal ${key}`).toBeLessThan(1);
      expect(Math.abs(size.photoWidth-size.photoHeight)).toBeLessThan(1);
      expect(size.clipped).toBe(false);
      expect(size.height,`${width}px: compact card height`).toBeLessThanOrEqual(width<=650?300:540);
      if(width>650)expect(size.width).toBeLessThanOrEqual(260);
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
    if(width===1440||width===390){
      const student=cards.filter({hasText:'Test Researcher'});
      await student.scrollIntoViewIfNeeded();
      await page.screenshot({path:`test-results/members-uniform-${width}.png`});
    }
  }
});

test('mobile member editor publishes and deletes a gallery photo and persists session',async({page})=>{
  await page.setViewportSize({width:390,height:844});const state=await mockBackend(page);
  await page.goto(connected);await page.getByRole('button',{name:'Open navigation'}).click();await page.locator('.member-access').click();
  await page.getByLabel('Email',{exact:true}).fill('tester@example.com');await page.getByLabel('Password',{exact:true}).fill('test-password-123');await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByLabel('Full name')).toBeVisible();
  expect(await page.locator('#member-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
  await page.locator('#gallery-form input[type=file]').setInputFiles({name:'lab.png',mimeType:'image/png',buffer:png});
  await page.getByLabel('Caption & image description').fill('A test lab moment');await page.getByRole('button',{name:'Publish photo',exact:true}).click();
  await expect(page.locator('#my-photos')).toContainText('A test lab moment');expect(state.photos).toHaveLength(1);
  await page.getByRole('button',{name:'Delete photo',exact:true}).click();await page.getByRole('button',{name:'Confirm delete',exact:true}).click();
  await expect(page.locator('#toast')).toHaveText('Photo deleted.');expect(state.photos).toHaveLength(0);expect(state.removed).toBe(1);
  await page.reload();await page.getByRole('button',{name:'Open navigation'}).click();await expect(page.locator('.member-access')).toContainText('My profile');
});

test('pending membership cannot reach the editor',async({page})=>{
  await mockBackend(page,{approved:false});await login(page);await expect(page.getByRole('heading',{name:'You’re almost here.'})).toBeVisible();await expect(page.getByLabel('Full name')).toHaveCount(0);await page.getByRole('button',{name:'Check approval'}).click();await expect(page.getByRole('heading',{name:'You’re almost here.'})).toBeVisible();await page.getByRole('button',{name:'Sign out',exact:true}).click();await expect(page.getByRole('heading',{name:'Welcome back.'})).toBeVisible();
});

test('signup, password reset, and password change provide real success or validation states',async({page})=>{
  const state=await mockBackend(page);await page.goto(connected);await page.locator('.member-access').click();await page.getByRole('button',{name:'Create an account',exact:true}).click();await page.getByLabel('Email',{exact:true}).fill('tester@example.com');
  const password=page.getByLabel('Password',{exact:true});
  await expect(password).toHaveAttribute('placeholder','At least 8 characters');
  await page.locator('#member-dialog').screenshot({path:'test-results/password-eight-characters.png'});
  await password.fill('Abc123!');await page.getByRole('button',{name:'Create account',exact:true}).click();
  expect(await password.evaluate(input=>input.validity.tooShort)).toBeTruthy();expect(state.signup).toBe(0);
  await password.fill('Abc1234!');await page.getByRole('button',{name:'Create account',exact:true}).click();await expect(page.locator('.form-feedback')).toContainText('Check your email');expect(state.signup).toBe(1);
  await page.getByRole('button',{name:'Back to sign in'}).click();await page.getByRole('button',{name:'Forgot password?'}).click();await page.getByLabel('Email',{exact:true}).fill('tester@example.com');await page.getByRole('button',{name:'Send reset link'}).click();await expect(page.locator('.form-feedback')).toContainText('reset link is on its way');expect(state.recovery).toBe(1);
  await page.getByRole('button',{name:'Close member area'}).click();await login(page);await page.getByRole('button',{name:'Change password'}).click();
  const newPassword=page.getByLabel('New password',{exact:true});
  await newPassword.fill('Abc123!');await page.getByLabel('Confirm password',{exact:true}).fill('Abc123!');await page.getByRole('button',{name:'Save password'}).click();
  expect(await newPassword.evaluate(input=>input.validity.tooShort)).toBeTruthy();expect(state.passwordUpdates).toBe(0);
  await newPassword.fill('Abc1234!');await page.getByLabel('Confirm password',{exact:true}).fill('Abc1235!');await page.getByRole('button',{name:'Save password'}).click();await expect(page.locator('.form-feedback')).toContainText('Passwords do not match');await page.getByLabel('Confirm password',{exact:true}).fill('Abc1234!');await page.getByRole('button',{name:'Save password'}).click();await expect(page.getByLabel('Full name')).toBeVisible();expect(state.passwordUpdates).toBe(1);
});

test('failed profile save keeps the form and cleans up its new image',async({page})=>{
  const state=await mockBackend(page,{failSave:true});await login(page);await page.getByLabel('Full name').fill('Test Member');await page.locator('input[name="avatar"]').setInputFiles({name:'portrait.png',mimeType:'image/png',buffer:png});await page.getByRole('button',{name:'Save profile',exact:true}).click();await expect(page.locator('#profile-form .form-feedback')).toContainText('Profile could not be saved');await expect(page.getByLabel('Full name')).toHaveValue('Test Member');expect(state.uploads).toBe(1);expect(state.removed).toBe(1);expect(state.profile).toBeNull();
});

test('upload errors are visible and do not create gallery records',async({page})=>{
  const state=await mockBackend(page,{failUpload:true});await login(page);await page.locator('#gallery-form input[type=file]').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:png});await page.getByLabel('Caption & image description').fill('Test');await page.getByRole('button',{name:'Publish photo',exact:true}).click();await expect(page.locator('#gallery-form .form-feedback')).toContainText('Upload denied');expect(state.photos).toHaveLength(0);
});

test('administration rejects visitors and regular members',async({page})=>{
  await mockBackend(page);await page.goto(connected+'/admin/');
  await expect(page.getByRole('heading',{name:'Administrator sign in'})).toBeVisible();
  await login(page);await expect(page.getByLabel('Full name')).toBeVisible();
  await page.getByRole('button',{name:'Close member area'}).click();await page.goto(connected+'/admin/');
  await expect(page.getByRole('heading',{name:'Administrator access required.'})).toBeVisible();
  await expect(page.locator('#admin-roster')).toHaveCount(0);
});

test('administrator approves members, assigns roles, suspends access, and sees last-admin errors',async({page})=>{
  const state=await mockBackend(page,{admin:true});await login(page);
  await page.getByRole('button',{name:'Manage members'}).click();
  await expect(page).toHaveURL(connected+'/admin/');await expect(page.locator('.admin-account')).toHaveCount(3);
  const own=page.locator(`form[data-account="${uid}"]`);
  await own.getByRole('combobox',{name:'Role for tester@example.com'}).selectOption('member');
  await own.getByRole('button',{name:'Save access'}).click();
  await expect(own.locator('.account-feedback')).toContainText('Keep at least one');
  await expect(page.getByRole('combobox',{name:'Access for unverified@example.com'}).locator('option[value="approved"]')).toHaveJSProperty('disabled',true);
  let request=page.locator('form[data-account="22222222-2222-4222-8222-222222222222"]');
  await request.getByRole('combobox',{name:'Access for new@example.com'}).selectOption('approved');
  await request.getByRole('button',{name:'Save access'}).click();
  await expect(page.locator('#toast')).toHaveText('Account access updated.');
  expect(state.changes[0].p_status).toBe('approved');
  await request.getByRole('combobox',{name:'Role for new@example.com'}).selectOption('admin');
  await request.getByRole('button',{name:'Save access'}).click();
  expect(state.changes).toHaveLength(1);
  await request.getByRole('button',{name:'Confirm change'}).click();
  await expect(request.getByRole('combobox',{name:'Role for new@example.com'})).toHaveValue('admin');
  await expect(request.getByRole('button',{name:'Save access'})).toBeEnabled();
  expect(state.changes[1].p_role).toBe('admin');
  await page.getByRole('searchbox',{name:'Search accounts'}).fill('new@example.com');await page.getByRole('button',{name:'Search',exact:true}).click();
  await expect(page.locator('.admin-account')).toHaveCount(1);
  await request.getByRole('combobox',{name:'Access for new@example.com'}).selectOption('suspended');
  await request.getByRole('button',{name:'Save access'}).click();await request.getByRole('button',{name:'Confirm change'}).click();
  await expect(request.getByRole('combobox',{name:'Access for new@example.com'})).toHaveValue('suspended');
  await expect(request.getByRole('button',{name:'Save access'})).toBeEnabled();
  expect(state.changes[2].p_status).toBe('suspended');
  await page.getByRole('searchbox',{name:'Search accounts'}).fill('');await page.getByRole('button',{name:'Search',exact:true}).click();
  await expect(page.locator('.admin-account')).toHaveCount(3);
  await page.screenshot({path:'test-results/admin-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
  await page.screenshot({path:'test-results/admin-mobile.png',fullPage:true});
});

for (const type of ['recovery','invite']) {
  test(`${type} email callback opens password setup and clears the callback URL`,async({page})=>{
    const state=await mockBackend(page);
    await page.goto(`${connected}/#access_token=${token()}&refresh_token=test-refresh&expires_in=3600&token_type=bearer&type=${type}`);
    await expect(page.getByRole('heading',{name:'Set your password.'})).toBeVisible();
    await page.getByLabel('New password',{exact:true}).fill('Abc1234!');
    await page.getByLabel('Confirm password',{exact:true}).fill('Abc1234!');
    await page.getByRole('button',{name:'Save password'}).click();
    await expect(page.getByLabel('Full name')).toBeVisible();
    expect(state.passwordUpdates).toBe(1);expect(new URL(page.url()).hash).toBe('');
  });
}
