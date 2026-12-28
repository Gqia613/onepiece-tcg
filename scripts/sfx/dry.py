# 「素朴(dry)」の組の作り方。紙と木の乾いた音に、短く重い低音を合わせる。使い方は build.py
# dry-shape.json は目標の形（音の高さ9区分 × 時間の区切りごとの、おおまかな強さ dB）。素材と計算の音を重ねてから、この形へ寄せる(match)。
import json,os
import numpy as np, parts as F
from parts import *
REF={k:np.array([[float(v) for v in r.split()] for r in s.split(' / ')]) for k,s in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'dry-shape.json'))).items()}
E=np.array([25,80,160,315,630,1250,2500,5000,10000,20000]);G=np.array([0,15,30,50,75,100,130,170,220,280,350,450,600,800,1050,1400,1900])/1000
C=np.sqrt(E[:-1]*E[1:])
def table(m,rows,at=0,warp=1):
    N=1024;w=.5-.5*np.cos(2*np.pi*np.arange(N)/N);f=np.fft.rfftfreq(N,1/R);z=np.clip(np.searchsorted(E,f,'right')-1,0,8);p=np.concatenate([np.zeros(N),m,np.zeros(N)]);o=[]
    for g in range(rows):
        s,e=int((at+G[g]*warp)*R),int((at+G[g+1]*warp)*R);a=np.zeros(9);n=0
        for q in range(s,max(e,s+1),max(128,(e-s)//4)):
            X=np.abs(np.fft.rfft(p[max(0,min(q+N//2,len(p)-N)):][:N]*w))**2*2/N/(w**2).sum();a+=np.bincount(z[1:],X[1:],9);n+=1
        o.append(10*np.log10(a/n+1e-9))
    return np.maximum(-79,np.array(o))
def match(x,ref,at=0,warp=1,it=4,lim=22):
    """x の帯域ごとの強さを、時間の区切りごとに ref へ寄せる（上げ下げは ±lim dB まで）"""
    T0=REF[ref];n=len(T0);mid=(G[:n]+G[1:n+1])/2*warp+at;N=512;h=128;w=np.sqrt(.5-.5*np.cos(2*np.pi*np.arange(N)/N));fr=np.fft.rfftfreq(N,1/R);lf=np.log(np.maximum(fr,30));tot=np.zeros_like(T0)
    y=x
    for _ in range(it):
        have=table(y.mean(0),n,at,warp);d=np.clip(T0-have,-14,14)*.8;d[T0<-70]=np.minimum(d[T0<-70],0);tot=np.clip(tot+d,-40,lim)
        z=np.concatenate([np.zeros((2,N)),x,np.zeros((2,N))],1);o=np.zeros_like(z)
        for s in range(0,z.shape[1]-N,h):
            t=(s+N/2-N)/R;row=[np.interp(t,mid,tot[:,b]) for b in range(9)];g=db(np.interp(lf,np.log(C),row));o[:,s:s+N]+=np.fft.irfft(np.fft.rfft(z[:,s:s+N]*w)*g,N)*w*.5
        y=o[:,N:-N]
    err=np.abs(np.where(T0>T0.max()-32,T0-table(y.mean(0),n,at,warp),np.nan));return y,np.nanmean(err)
def squash(x,mk=7.,th=-16.,ra=4.):   # 小さい音を持ち上げ、大きい音の頭だけ残して詰める
    lv=20*np.log10(np.abs(x).max(0)+1e-6);e=np.empty_like(lv);a,r=np.exp(-1/(R*.004)),np.exp(-1/(R*.18));c=-90.
    for i,v in enumerate(lv): k=a if v>c else r;c=k*c+(1-k)*v;e[i]=c
    k=20.;o=e-th;red=np.where(o<=-k/2,0,np.where(o>=k/2,o,(o+k/2)**2/2/k))*(1-1/ra);x=x*db(mk-red);c=.6;a=np.abs(x);return np.where(a>c,np.sign(x)*(c+(.96-c)*np.tanh((a-c)/(.96-c))),x)
def kick(f0,f1,drop,dur,drive=2.): x=F.kick(f0,f1,drop,dur,drive);n=int(len(x)*.45);x[-n:]*=np.cos(np.linspace(0,np.pi/2,n))**2;return x   # 低音の終わりをなめらかに
def tone(fs,dur,atk=.004,rel=.3,det=.00015):
    t=T(dur);o=np.zeros((2,len(t)))
    for f,g in fs:
        for ch in range(2):
            for s in(-det,det): o[ch]+=g*np.sin(2*np.pi*f*(1+s*(1+.3*ch))*t)
    return fade(o/np.abs(o).max()*np.minimum(1,t/atk)*np.exp(-np.maximum(0,t-(dur-rel*2))/rel),.001,.03)
def pad(ch,dur,cut,swell,rel):  # ゆっくり満ちる和音
    t=T(dur);o=np.zeros((2,len(t)))
    for f in ch:
        for c in range(2):
            for d in(-.004,-.0013,.0017,.0046): ph=(f*(1+d+F.rng.uniform(-.0005,.0005))*t+F.rng.uniform())%1;o[c]+=2*ph-1
    o/=np.abs(o).max();lo=eq(o,60,cut*.4);hi=eq(o,60,cut);p=np.minimum(1,t/swell);env=p**1.7*np.where(t<dur-rel*2,1,np.exp(-(t-dur+rel*2)/(rel*.55)));return fade((lo*(1-p**2)+hi*p**2)*env,.01,.08)
def boom(b,at,size=1.,g=0):  # 重い一撃の芯：先に硬い当たり、すぐ後ろから低音
    b.add(smp(HT('wood_hit_02'),.85,.05,300,2600),at,g-6);b.add(kick(150,75/size**.6,.02,.3*size,1.8),at+.022,g);b.add(kick(260,106/size**.5,.012,.16*size,1.6),at+.022,g-7);b.add(smp(HT('hit_10'),.75,.12*size,120,3000),at+.02,g-10,0,.2);b.add(smp(HT('rock_falling_02'),.8,.12,600,5000),at+.03,g-20,0,-.2);return b
def hits(b,at,top=0.):
    boom(b,at);b.add(smp(HT('wood_breaking_03'),.8,.06,500,12000),at+.012,-8+top);return b
def rub(dur,lo,hi): # 紙がこすれる音。粒の粗いざらつきを付ける
    n=int(R*dur);g=np.repeat(F.rng.uniform(.25,1,n//60+1),60)[:n];g=np.convolve(g,np.ones(90)/90,'same');return fade(eq(F.rng.standard_normal(n)*g,lo,hi)*.4,.004,.008)
def card(b,at,g=0,big=0): # カードが台に当たる：紙の面＋台の低い鳴り
    b.add(smp(CA('card-place-1'),.95,.05),at,g-2);b.add(smp(CA('card-shove-1'),.9,.05,400),at,g-6);b.add(smp(RP('bookPlace1'),.9,.05,60,2500),at,g-4);b.add(kick(190,58 if big else 70,.01,.05,1.6),at,g);b.add(snap(1.5,2500),at,g-14);return b
def mk(k):
    b=Bus(6. if k in('win','lose') else 2.4);e=None
    if k=='click': b.add(smp(UI('tick_002'),.8,.02),0,-3);b.add(modal(1090,[(1,1,1),(1.78,.7,.8),(.79,.7,1),(.2,.5,1)],.03),0,0);x,e=match(b.d,'click');return x[:,:int(R*.05)],e
    if k=='pick': card(b,.002);b.add(kick(260,150,.008,.045,1.6),.002,0);x,e=match(b.d,'flip');return x,e
    if k=='draw': b.add(smp(CA('card-slide-4'),1.,.12,900),0,-14);card(b,.037);x,e=match(b.d,'draw');return x,e
    if k=='don':  # 2枚分を続けて置く（2枚目は少し高い）
        def one(r): c=Bus(.4);c.add(smp(CA('chip-lay-3'),.85*r,.05),0,-4);c.add(smp(CA('chips-stack-4'),.8*r,.04,400),0,-7);c.add(kick(240*r,106*r,.01,.05,1.7),0,0);c.add(kick(330*r,187*r,.008,.035,1.5),0,-3);return match(c.d,'don')
        a,e=one(1.);c,_=one(1.19);o=np.zeros((2,int(R*.6)));o[:,:a.shape[1]]+=a;i=int(.09*R);o[:,i:i+c.shape[1]]+=c;return o,e
    if k=='attach': b.add(smp(CA('card-slide-2'),1.,.2,300),0,-10);b.add(rub(.215,250,16000),0,-15);b.add(swoosh(.215,lambda p:170,lambda p:1,.9,0),0,-14);b.add(kick(200,117,.01,.08,1.4),.02,-9);b.add(smp(RP('metalLatch'),.9,.06),.2,-2);b.add(smp(CA('chip-lay-1'),.9,.05),.2,-4);b.add(kick(280,117,.01,.06,1.6),.2,-1);b.add(modal(2170,PLATE,.18),.205,-14);x,e=match(b.d,'attach');return x,e
    if k=='summon': b.add(smp(CA('card-slide-6'),1.1,.15,1200),0,-12);b.add(rub(.075,200,15000),0,-18);b.add(rub(.09,300,9000),.085,-26);card(b,.06,0,1);x,e=match(b.d,'play',at=-.024);return x,e
    if k=='swing': b.add(swoosh(.42,lambda p:300+160*np.sin(np.pi*min(1,p*1.5)),bell(.55,1.5,3.5),.6,.9),0,0);b.add(swoosh(.42,lambda p:75,bell(.6,1.6,3.5),.5,.9),0,-5);b.add(swoosh(.42,lambda p:2500,bell(.55,2,3.5),1.2,1.),0,-22);x,e=match(b.d,'swing',at=.03,warp=1.45);return x,e
    if k=='attack': b.add(smp(RP('drawKnife2'),.95,.7,900,16000,lead=.45),0,-2);b.add(swoosh(.62,up(1700,3600),bell(.72,2.2,5),.5,1.),0,-6);b.add(tone([(2350,1),(2303,.4),(2658,.3),(3480,.35),(4710,.2)],.62,.4,.08),0,-10);x,e=match(b.d,'attack');return x,e
    if k=='hit': hits(b,0,-8);x,e=match(b.d,'hit');return x,e
    if k in('block','guard'):
        b.add(smp(HT('wood_hit_02'),.75,.1,150,9000),0,-3);b.add(kick(230,77,.014,.26,1.8),0,0);b.add(modal(229,[(1,1,1),(1.36,.6,.8),(1.62,.4,.7)],.3),0,-10);b.add(smp(HT('metal_hit_05'),.7,.07,500),0,-12);b.add(snap(2,2500),0,-9);x,e=match(b.d,'block')
        if k=='guard': c=Bus(1.2);c.add(modal(1180,PLATE,.45),0,0);c.add(smp(RP('metalPot3'),.85,.1,900,12000),0,-2);x[:,:int(1.2*R)]+=c.d*db(-21)
        return x,e
    if k=='counter': t=T(.23);b.add(fade(np.sin(2*np.pi*(262+34*np.exp(-t/.006))*t)*np.where(t<.17,1,np.exp(-(t-.17)/.014)),.001,.02),0,-8);b.add(smp(UI('click_002'),.8,.03),0,-17);b.add(tone([(262,1),(524,.12)],.2,.02,.05),.27,-40);return b.d,None
    if k=='ko': boom(b,0,1.7,1);b.add(kick(70,33,.08,.75,1.6),.03,0);b.add(smp(HT('wood_breaking_03'),.7,.12,300,6000),.03,-8);b.add(smp(HT('rock_breaking_02'),.7,.3,150,3000),.05,-14,0,.2);x,e=match(b.d,'ko');return x,e
    if k=='trigger': # 木を三つ、上がっていく短い合図＋最後に重い当たり
        for i,(at,f) in enumerate(((0,392),(.1,523.3),(.2,784))): b.add(tone([(f,1),(f*2,.16),(f*3.01,.05)],.5 if i==2 else .2,.004,.12 if i==2 else .05),at,-13+i);b.add(smp(CA('chip-lay-3'),.9,.03,300),at,-20)
        c=Bus(1.2);hits(c,0);y,e=match(c.d,'playBig');n=int(.19*R);b.d[:,n:n+y.shape[1]]+=y;return b.d,e
    if k in('reveal','summonRare','summonSec'):
        at={'reveal':.4,'summonRare':.378,'summonSec':.378}[k];g=0 if k=='summonSec' else -1
        s=swoosh(at+.03,up(200,900 if k=='summonSec' else 1500,1.4),bell(.93,2.4,12),.7,.9);b.add(s,0,-13 if k!='reveal' else -11);b.add(swoosh(at+.03,up(2500,6500),bell(.95,3,14),.7,1.),0,-25)
        c=Bus(1.6);hits(c,0);y,e=match(c.d,'playBig');i=int(at*R);b.d[:,i:i+y.shape[1]]+=y*db(g)
        if k=='summonSec': c=Bus(1.6);c.add(kick(70,33,.08,.75,1.6),.022,0);b.d[:,i:i+c.d.shape[1]]+=c.d*db(-9)
        if k!='reveal': b.add(tone([(659.3,1),(1318.5,.4),(1975.5,.12)] if k=='summonRare' else [(440,1),(659.3,.6),(1318.5,.2)],1.1,.02,.22),at+.02,-22)
        return b.d,e
    if k=='turnstart': b.add(tone([(880,1),(1760,.03)],.75,.006,.17),0,-16);b.add(tone([(1318.5,1),(2637,.02)],1.0,.006,.2),.28,-17);b.add(smp(UI('tick_002'),.7,.02),0,-24);return b.d,None
    if k=='turnover': # 木を軽く打ち、低い鐘がふくらむ
        b.add(modal(493,[(1,1,1),(.615,.7,1),(1.13,.6,.8),(1.85,.12,.6)],.16),0,-12);b.add(tone([(293.7,1),(440,.3),(146.8,.22)],1.1,.3,.2),.02,-17);return b.d,None
    if k=='finish':
        c=Bus(2.);boom(c,0,1.7,1);c.add(kick(70,33,.08,.8,1.6),.03,0);c.add(smp(HT('wood_breaking_03'),.7,.14,300,9000),.03,-7);y,e=match(c.d,'ko');b.d[:,:y.shape[1]]+=y*db(1.5)
        c=Bus(1.6);hits(c,0,3);y,_=match(c.d,'playBig');b.d[:,:y.shape[1]]+=y*db(-2);b.add(kick(52,26,.2,1.4,1.5),.05,-6);b.add(smp(HT('rock_breaking_02'),.55,.6,120,2500),.06,-17);return b.d,e
    if k=='win': b.add(pad([146.8,220,293.7],2.6,1500,1.2,.5),0,-15);b.add(pad([196,293.7,392,493.9],2.2,2200,.9,.5),1.1,-13);b.add(pad([220,293.7,370,440,587.3,880],3.4,3200,.8,.9),2.0,-11);b.add(kick(90,42,.05,.7,1.5),2.05,-15);return b.d,None
    if k=='lose': b.add(pad([110,220,261.6,329.6],2.4,1100,.9,.5),0,-14);b.add(pad([87.3,174.6,220,261.6],3.6,800,1.0,1.1),1.4,-12);b.add(kick(70,36,.08,.9,1.4),1.45,-15);return b.d,None
def render(k):
    F.rng=globals()['rng']=np.random.default_rng(300+NAMES.index(k));x,_=mk(k);x=squash(x)*db({'pick':-5,'counter':-2}.get(k,0))
    m=np.abs(x).max(0);on=np.where(m>.0035)[0];x=x[:,:min(x.shape[1],on[-1]+200)];f=min(int(R*.03),x.shape[1]//4);x[:,-f:]*=np.linspace(1,0,f)
    return x if k in('summon','swing','reveal','summonRare','summonSec') else x[:,max(0,on[0]-20):]   # 山の時刻が決まっている音は頭を切らない
