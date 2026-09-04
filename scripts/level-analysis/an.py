import csv,json,statistics as st,math,sys
def load(name):
    rows=list(csv.DictReader(open(f'bq/{name}.csv')))
    for r in rows:
        for k in list(r):
            if k!='platform': r[k]=float(r[k]) if r[k] not in('','null') else 0.0
        r['lvl']=int(r['lvl'])
    return rows
def feats(path):
    out={}
    for l in json.load(open(path)):
        arr=l.get('arrows') or []; n=len(arr) if isinstance(arr,list) else 0
        w=l.get('gridW') or 0; h=l.get('gridH') or 0
        out[int(l['id'])]={'w':w,'h':h,'n':n,'tag':l.get('difficulty',''),'cells':w*h,'density':round(n/(w*h),3) if w*h else None}
    return out
KEYS=['starters','completers','start_events','fail_events','users_failed','comp_elig','cont_elig','comp_ad','cont_ad','comp_noad','cont_noad','uninst_last_here','never_completed']
def corr(pairs):
    if len(pairs)<20: return None
    xs,ys=zip(*pairs); mx,my=st.mean(xs),st.mean(ys); num=sum((x-mx)*(y-my) for x,y in pairs); den=math.sqrt(sum((x-mx)**2 for x in xs)*sum((y-my)**2 for y in ys)); return num/den if den else None
def analyse(name,featpath,maxlvl=2000,label=None):
    rows=load(name); F=feats(featpath)
    comb={}; plat={'ANDROID':{},'IOS':{}}
    for r in rows:
        L=r['lvl']
        if L>maxlvl or L<1: continue
        d=comb.setdefault(L,{k:0.0 for k in KEYS}|{'med':None,'and_starters':0.0})
        for k in KEYS: d[k]+=r[k]
        if r['platform']=='ANDROID': d['med']=r['med_secs_to_win']; d['and_starters']=r['starters']
        plat[r['platform']][L]=r
    Ls=sorted(comb); M={}
    for L in Ls:
        d=comb[L]; nxt=comb.get(L+1)
        m={'starters':d['starters'],'comp_elig':d['comp_elig'],'comp_ad':d['comp_ad'],'comp_noad':d['comp_noad'],'med_secs':d['med'],'and_starters':d['and_starters']}
        m['clear']=d['completers']/d['starters'] if d['starters'] else None
        m['fails_per_starter']=d['fail_events']/d['starters'] if d['starters'] else None
        m['pct_failed']=d['users_failed']/d['starters'] if d['starters'] else None
        m['exit']=1-nxt['starters']/d['starters'] if nxt and d['starters']>=100 else None   # classic per-level churn (incl. fail-quit)
        m['drop']=1-d['cont_elig']/d['comp_elig'] if d['comp_elig']>=100 else None            # post-WIN drop-off
        m['drop_ad']=1-d['cont_ad']/d['comp_ad'] if d['comp_ad']>=100 else None
        m['drop_noad']=1-d['cont_noad']/d['comp_noad'] if d['comp_noad']>=100 else None
        m['ad_share']=d['comp_ad']/d['comp_elig'] if d['comp_elig'] else None
        m['uninst']=d['uninst_last_here']/d['and_starters'] if d['and_starters']>=100 else None
        m['feat']=F.get(L,{}); M[L]=m
    # excess over ±25-level local median, in binomial SEs (n = denominator), plus excess in points
    def score(key,nkey):
        vals={L:M[L][key] for L in Ls if M[L][key] is not None}
        for L in vals:
            nb=[vals[k] for k in vals if abs(k-L)<=25 and k!=L]
            if len(nb)<8: continue
            med=max(st.median(nb),0.005); n=M[L][nkey]; se=math.sqrt(med*(1-med)/n) if n else None
            M[L]['x_'+key]=vals[L]-med
            M[L]['z_'+key]=(vals[L]-med)/se if se else None
    score('drop','comp_elig'); score('drop_noad','comp_noad'); score('uninst','and_starters'); score('exit','starters'); score('pct_failed','starters')
    def pres(P):
        vals={L:(1-plat[P][L]['cont_elig']/plat[P][L]['comp_elig']) for L in plat[P] if plat[P][L]['comp_elig']>=100 and 1<=L<=maxlvl}
        res={}
        for L in vals:
            nb=[vals[k] for k in vals if abs(k-L)<=25 and k!=L]
            if len(nb)>=8: res[L]=vals[L]-st.median(nb)
        return res
    a,i=pres('ANDROID'),pres('IOS'); common=[L for L in a if L in i]; rel=corr([(a[L],i[L]) for L in common])
    fc=corr([(M[L]['pct_failed'],M[L]['exit']) for L in Ls if M[L].get('exit') is not None and M[L]['pct_failed'] is not None])
    uc=corr([(M[L]['pct_failed'],M[L]['uninst']) for L in Ls if M[L]['uninst'] is not None and M[L]['pct_failed'] is not None])
    gaps=[(L,M[L]['drop_ad']-M[L]['drop_noad']) for L in Ls if M[L]['drop_ad'] is not None and M[L]['drop_noad'] is not None]
    s1=M[1]['starters'] if 1 in M else None
    reach={k:round(100*M[k]['starters']/s1,1) for k in (5,8,10,20,30,50,100,200,300,500,1000) if k in M and s1}
    flagged=[]
    for L in Ls:
        m=M[L]; best=None
        for key,minx in (('drop',0.02),('drop_noad',0.02),('uninst',0.01),('exit',0.03)):
            z=m.get('z_'+key); x=m.get('x_'+key)
            if z is not None and z>=3 and x>=minx and (best is None or z>best[1]): best=(key,z,x)
        if best and m['starters']>=300: flagged.append({'lvl':L,'why':best[0],'z':round(best[1],1),'excess_pts':round(100*best[2],1)})
    flagged.sort(key=lambda t:-t['z'])
    out={'name':name,'label':label or name,'levels':{L:M[L] for L in Ls},'reliability':rel,'n_common':len(common),'fail_exit_corr':fc,'fail_uninst_corr':uc,'ad_gap_levels':len(gaps),'ad_gap_mean_pts':round(100*st.mean([g for _,g in gaps]),1) if gaps else None,'reach':reach,'flagged':flagged}
    json.dump(out,open(f'an_{name}.json','w'))
    print(f"\n===== {label or name} =====  levels {len(Ls)} | Android-vs-iOS reliability r={rel and round(rel,2)} ({len(common)} lv) | corr(%failed→exit)={fc and round(fc,2)} corr(%failed→uninstall)={uc and round(uc,2)}")
    print(f"  reach % of L1: {reach}")
    print(f"  ad-exposed minus ad-free post-win drop-off: {out['ad_gap_mean_pts']:+} pts mean ({len(gaps)} levels)")
    print(f"  FLAGGED ({len(flagged)}): "+', '.join(f"L{f['lvl']}[{f['why']} +{f['excess_pts']}pt z{f['z']}]" for f in flagged[:28]))
    print("    lvl | starters | clear | %fail | exit | post-win drop (ad / no-ad) | uninst | grid  n  tag | med s")
    for f in flagged[:16]:
        L=f['lvl']; m=M[L]; ft=m['feat']; pc=lambda v:'  -  ' if v is None else f"{100*v:5.1f}"
        print(f"  {L:5} | {int(m['starters']):7} | {pc(m['clear'])} | {pc(m['pct_failed'])} | {pc(m['exit'])} | {pc(m['drop'])} ({pc(m['drop_ad'])} / {pc(m['drop_noad'])}) | {pc(m['uninst'])} | {ft.get('w')}x{ft.get('h')} {ft.get('n')} {ft.get('tag')} | {m['med_secs'] and int(m['med_secs'])}")
if __name__=='__main__':
    analyse('arrow_q1','levels_arrow-sort-out.json',label='ARROW (Jul1-Sep2)')
    analyse('tmo_old_q1','levels_tmo_old.json',892,label='TMO old levels (Jul21-Aug27)')
    analyse('tmo_new_q1','levels_tmo_new.json',label='TMO on Arrow levels (Aug29-Sep2)')
    analyse('worm_q1','levels_worm-maze.json',label='WORM MAZE (Aug6-Sep2)')
