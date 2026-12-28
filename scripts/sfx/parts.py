# 操作音の部品と、「重厚(heavy)」「鋭い(sharp)」の2組の作り方。使い方は build.py
# 層＝立ち上がり(snap)・低音(kick)・質感(録音素材 smp)・余韻(hall) を重ね、最後に詰めて(master)締める。
import numpy as np,os,struct,sys
SRC=(sys.argv+['.'])[1]   # 素材フォルダ
def rd(f):
    b=open(f,'rb').read();i=12
    while i<len(b):
        k,n=b[i:i+4],struct.unpack('<I',b[i+4:i+8])[0]
        if k==b'data': return np.frombuffer(b[i+8:i+8+n-n%2],'<i2').astype(float)/32768
        i+=8+n+n%2
R=44100; rng=np.random.default_rng(11)
db=lambda d:10**(d/20)
T=lambda s:np.arange(int(R*s))/R
class Bus:
    def __init__(s,sec=3.2): s.d=np.zeros((2,int(R*sec)));s.w=np.zeros((2,int(R*sec)))
    def add(s,x,at=0,g=0,wet=0,pan=0):
        x=np.atleast_2d(x);x=np.repeat(x,2,0) if x.shape[0]==1 else x
        i=int(at*R);n=min(x.shape[1],s.d.shape[1]-i);k=db(g)*np.array([[np.cos((pan+1)*np.pi/4)],[np.sin((pan+1)*np.pi/4)]])*1.414
        s.d[:,i:i+n]+=x[:,:n]*k;s.w[:,i:i+n]+=x[:,:n]*k*wet;return s
def eq(x,lo=0,hi=0,peaks=()):       # lo以下とhi以上を切る / peaks=(Hz,dB,幅oct)
    n=x.shape[-1];m=int(2**np.ceil(np.log2(n*2)));F=np.fft.rfft(x,m);f=np.fft.rfftfreq(m,1/R)+1e-9;H=np.ones_like(f)
    if lo: H*=(f/lo)**2/np.sqrt(1+(f/lo)**4)
    if hi: H/=np.sqrt(1+(f/hi)**6)
    for c,g,w in peaks: H*=db(g*np.exp(-.5*(np.log2(f/c)/w)**2))
    return np.fft.irfft(F*H,m)[...,:n]
def sat(x,d): return np.tanh(x*d)/np.tanh(d)
def fade(x,a=.0008,b=.004):
    x=x.copy();i,j=max(1,int(a*R)),max(1,int(b*R));x[...,:i]*=np.linspace(0,1,i);x[...,-j:]*=np.linspace(1,0,j);return x
def kick(f0,f1,drop,dur,drive=2.):  # 高い所から落ちる低音＝腹に来る打撃
    t=T(dur*1.6);f=f1+(f0-f1)*np.exp(-t/drop);x=np.sin(2*np.pi*np.cumsum(f)/R+.6)*np.exp(-(t/dur*2.2)**1.15);return fade(sat(x,drive))
def snap(ms=3,hp=2500,hi=14000):    # 立ち上がりの「カッ」
    t=T(ms*5/1000);return fade(eq(rng.standard_normal(len(t))*np.exp(-t/(ms/1000)),hp,hi),.0002)*.8
def swoosh(dur,f,env,q=.7,wide=.5): # 風切り。f(p)=中心Hz, env(p)=強さ, p=0..1
    n=int(R*dur);N=1024;h=N//4;w=np.hanning(N);fr=np.fft.rfftfreq(N,1/R)+1e-9;o=np.zeros((2,n+N))
    c=rng.standard_normal(n+N)
    for ch in range(2):
        z=c*(1-wide)+rng.standard_normal(n+N)*wide
        for i in range(0,n,h):
            p=i/n;o[ch,i:i+N]+=np.fft.irfft(np.fft.rfft(z[i:i+N]*w)*np.exp(-.5*(np.log2(fr/f(p))/q)**2))*w*env(p)
    o=o[:,:n];return o/np.abs(o).max()
def modal(f,parts,dur,bright=1.):   # 金属・鐘・太鼓の胴鳴り。parts=(比, 強さ, 減衰)
    t=T(dur);o=np.zeros((2,len(t)))
    for r,g,d in parts:
        for ch in range(2): o[ch]+=g*np.sin(2*np.pi*f*r*(1+rng.uniform(-.0012,.0012))*t+rng.uniform(0,6.28))*np.exp(-t/(dur*.22*d))
    return fade(o/np.abs(o).max(),.0005)
BLADE=[(1,.6,1),(1.47,.9,.9),(2.09,1,.8),(2.56,.8,.7),(3.39,.8,.6),(4.08,.6,.5),(5.24,.5,.4),(6.7,.35,.3)]
PLATE=[(1,1,1),(1.58,.8,.75),(2.24,.75,.6),(2.92,.6,.45),(3.76,.5,.36),(5.1,.35,.25)]
DRUM=[(1,1,1),(1.59,.55,.5),(2.14,.4,.38),(2.65,.25,.3),(3.16,.18,.22)]
def smp(n,rate=1,cut=0,lo=0,hi=0,pk=(),drive=0,lead=.004): # 録音素材。山の直前から使い、cut秒で締める
    x=rd(os.path.join(SRC,n+'.wav'));x=x/np.abs(x).max();q=max(0,int(np.argmax(np.abs(x)))-int(R*lead*rate));x=x[q:]
    if rate>1:x=eq(x,0,R/2/rate*.85)
    m=int(len(x)/rate);x=np.interp(np.arange(m)*rate,np.arange(len(x)),x)
    if cut: t=np.arange(len(x))/R;x=x*np.exp(-np.maximum(0,t-cut*.25)/(cut*.28));x=x[:int(R*cut*1.8)]
    if lo or hi or pk:x=eq(x,lo,hi,pk)
    x=x/np.abs(x).max();return fade(sat(x,drive) if drive else x,.0004,.006)
def brass(fs,dur,cut=2600,atk=.018,rel=.35): # 厚い和音。鋸波を少しずつずらして重ねる
    t=T(dur+rel);env=np.minimum(1,t/atk)*np.where(t<dur,.72+.28*np.exp(-t/.09),(.72)*np.exp(-(t-dur)/(rel*.3)));o=np.zeros((2,len(t)))
    for f in fs:
        for ch in range(2):
            for d in (-.0045,-.0015,.0018,.005):
                ph=(f*(1+d+rng.uniform(-.0006,.0006))*t+rng.uniform())%1;o[ch]+=(2*ph-1)
    o/=np.abs(o).max();dark=eq(o,70,cut*.32);br=eq(o,70,cut);k=np.exp(-t/.16)*.75+.25*np.minimum(1,t/atk);return fade(sat((dark*(1-k)+br*k)*env,1.6),.002,.03)
def hall(sec,pre,lo,hi):
    t=T(sec);o=np.stack([eq(rng.standard_normal(len(t))*np.exp(-t*6.9/sec),lo,hi) for _ in range(2)]);z=np.zeros((2,int(R*pre)));o=np.concatenate([z,o],1);return o/np.sqrt((o**2).sum(1,keepdims=True))
def conv(x,h): n=x.shape[1]+h.shape[1];m=int(2**np.ceil(np.log2(n)));return np.fft.irfft(np.fft.rfft(x,m)*np.fft.rfft(h,m),m)[:,:x.shape[1]]
def lv(x):
    m=x.mean(0);return 20*np.log10(max(np.sqrt((m[i:i+441]**2).mean()) for i in range(0,len(m)-441,220))+1e-9)
STY={'heavy':dict(low=2.5,tail=1.25,air=0,hall=1.7),'sharp':dict(low=-1.5,tail=.6,air=4,hall=.8)}
def master(b,target,st,room=1.):
    s=STY[st];H=hall(s['hall']*(.55+.45*room),.012,260,7500 if st=='heavy' else 11000)
    x=b.d+conv(b.w,H)*s['tail'];x=eq(x,34,0,((75,s['low'],.8),(6500,s['air'],1.1)));x=x*db(target-lv(x))
    # 小さいスピーカーでも迫力が残るよう、低音から倍音を作って中音域へ足す
    hp=lambda y:eq(eq(y,300),300)
    want=target-(8.5 if st=='heavy' else 7);have=lv(hp(x))
    if have<want:
        lo=eq(x,0,240);ex=np.tanh(lo/(np.abs(lo).max()+1e-9)*7);ex=eq(ex*np.sqrt(np.minimum(1,np.abs(eq(np.abs(lo),0,25))/np.abs(lo).max()*2.2)),320,1500,((700,3,.8),))
        ex*=np.sqrt(max(0,db(want)**2-db(have)**2))/db(lv(hp(ex)));x=x+ex;x=x*db(target-lv(x))
    # 頭を残して中身を詰める → 天井で丸める
    e=np.abs(x).max(0);k=int(R*.004);pk=np.convolve(e,np.ones(k)/k,'same');g=np.minimum(1,(db(-9)/np.maximum(pk,1e-6))**.35);x=x*g*db(1.5)
    c=.62;a=np.abs(x);x=np.where(a>c,np.sign(x)*(c+(.96-c)*np.tanh((a-c)/(.96-c))),x)
    e=np.abs(x).max(0);end=min(x.shape[1],np.where(e>.0035)[0][-1]+300);x=x[:,:end];f=min(int(R*.06),end//3);x[:,-f:]*=np.linspace(1,0,f);return x
up=lambda a,b,c=1.:(lambda p:a*(b/a)**(p**c))
bell=lambda pk,a=2.2,d=3.:(lambda p:(p/pk)**a if p<pk else np.exp(-(p-pk)/(1-pk+1e-9)*d))
CA,UI,RP,HT=[(lambda n,p=p:p+n) for p in('casino__','ui__','rpg__','hit__bfh1_')]
def cine(b,at,size=1.,g=0): # 大きい一撃（命中・KO・とどめの共通の芯）
    b.add(snap(2.5,2200),at,g-3);b.add(kick(210,46/size**.35,.028*size,.26*size,3.),at,g+1);b.add(kick(420,120,.012,.07,2.),at,g-5)
    b.add(smp(HT('hit_10'),.8,.1,500,9000,drive=2),at,g-5,.25);b.add(smp(HT('wood_breaking_03'),.62,.16*size,250,6000,drive=2.5),at,g-6,.35);return b
def make(k):
    b=Bus()
    if k=='click': b.add(snap(1.2,3200),0,-4);b.add(kick(1500,420,.004,.022,1.5),0,0);b.add(smp(UI('tick_002'),.8,.02),0,-9);return b,-19,.1
    if k=='pick': b.add(smp(CA('card-slide-6'),1.25,.05,300,9000),0,0,.05);b.add(kick(330,120,.008,.04,2),.004,-3);b.add(snap(1.5,3500),0,-10);return b,-17,.1
    if k=='draw': b.add(swoosh(.1,up(1400,5200),bell(.75,1.6,4),.6),0,-5,.05);b.add(smp(CA('card-slide-4'),1.05,.07,500,12000),.035,-2,.06);b.add(smp(CA('card-place-2'),1.1,.05,350),.085,0,.08);b.add(kick(260,95,.009,.05,2),.085,-1);return b,-13,.15
    if k=='don': b.add(smp(CA('chips-stack-4'),.72,.05,600,12000,drive=1.5),0,-2,.08);b.add(kick(240,92,.01,.055,2.4),0,0);b.add(smp(CA('chip-lay-3'),.8,.06),0,-3);b.add(modal(2350,PLATE,.16),.002,-13,.15);return b,-12,.2
    if k=='attach': b.add(swoosh(.13,up(500,4200),bell(.92,2,6),.7),0,-6);b.add(smp(RP('metalLatch'),.8,.07,500,12000,drive=1.5),.115,-3,.12);b.add(kick(300,85,.011,.075,2.6),.115,1);b.add(modal(1760,BLADE,.35),.12,-13,.3);return b,-12,.3
    if k=='summon': # 60ms 目に着地（画面の着地に合わせてある）
        b.add(swoosh(.075,up(700,2600),bell(.9,1.5,6),.8),0,-9);b.add(kick(190,52,.022,.17,3),.06,1.5);b.add(smp(RP('bookPlace1'),.72,.12,70,5000,drive=2),.06,-1,.2);b.add(smp(CA('card-place-1'),.9,.05,700,13000),.06,-3,.1);b.add(snap(2,2800),.06,-6,.1);b.add(smp(HT('rock_falling_02'),.9,.12,900,9000),.085,-15,.4);return b,-8.5,.45
    if k=='swing': b.add(swoosh(.25,lambda p:260*(1+7*p**2.2),bell(.93,2.4,9),.75),0,0,.05);b.add(swoosh(.25,lambda p:1600*(1+2.6*p**2),bell(.95,3.5,9),.5),0,-7);return b,-14,.2
    if k=='attack': b.add(modal(1480,BLADE,.85),.045,-8,.55);b.add(modal(2217,BLADE,.6),.05,-14,.6);b.add(smp(RP('knifeSlice'),.92,.2,1200,15000,lead=.05),0,1,.3);b.add(swoosh(.2,up(350,1500),bell(.45,1.6,3.5),.8),0,-4);b.add(kick(190,80,.016,.07,2.4),.045,-9);b.add(snap(1.5,4000),.045,-6,.2);return b,-12.5,.7
    if k=='hit': cine(b,0,1.15);b.add(smp(HT('rock_breaking_01'),.75,.22,500,8000,drive=1.6),.012,-9,.5);b.add(modal(58,DRUM,.7),0,-6);return b,-7,.75
    if k=='guard': b.add(snap(2,3000),0,-3);b.add(modal(690,PLATE,.55),0,-3,.45);b.add(smp(RP('metalPot3'),.82,.12,400,11000,drive=2),0,-3,.3);b.add(kick(230,78,.016,.12,3),0,1);b.add(smp(HT('metal_falling_03'),1.1,.12,3000),.02,-13,.5);return b,-9,.6
    if k=='block': b.add(kick(210,70,.018,.13,3),.0,1);b.add(smp(HT('wood_hit_02'),.7,.1,60,3500,drive=2),0,-2,.2);b.add(smp(HT('metal_hit_05'),.62,.14,200,8000,drive=2),0,-3,.35);b.add(modal(430,PLATE,.35),.004,-10,.4);return b,-9.5,.5
    if k=='counter': b.add(swoosh(.09,up(900,6000),bell(.95,1.6,9),.6),0,-6);b.add(kick(520,110,.02,.13,3),.08,0);t=T(.22);z=sat(np.sin(2*np.pi*np.cumsum(2600*np.exp(-t/.05)+340)/R+3.2*np.sin(2*np.pi*173*t))*np.exp(-t/.06),1.8);b.add(fade(z),.08,-8,.5);b.add(modal(2093,BLADE,.6),.085,-10,.6);b.add(snap(2,3500),.08,-6,.2);return b,-11,.7
    if k=='ko': b.add(smp(RP('knifeSlice2'),1.05,.1,1500,15000),0,-6,.3);cine(b,.045,1.5,1);b.add(smp(HT('glass_breaking_06'),.72,.34,700,13000,drive=1.4),.06,-8,.55);b.add(smp(HT('rock_breaking_02'),.7,.4,200,5000),.08,-11,.5);b.add(modal(49,DRUM,1.1),.045,-4);return b,-5.5,1.
    if k=='trigger': cine(b,0,.8,-2);b.add(swoosh(.32,up(7000,1200),lambda p:np.exp(-p*5)*(rng.random()>.35),.8),0,-6,.4);b.add(brass([146.8,220,293.7,440],.16,4200),.01,-6,.5);b.add(modal(1760,BLADE,.8),.01,-14,.6);return b,-9,.8
    if k=='reveal': b.add(swoosh(.44,up(180,4200,1.4),bell(.985,2.2,20),.8),0,-4,.1);t=T(.42);b.add(fade(np.sin(2*np.pi*np.cumsum(55*2**(t/.42*1.6))/R)*(t/.42)**2,.01,.01),0,-7);cine(b,.42,1.1,0);b.add(brass([73.4,146.8,220,261.6,349.2],.5,3600),.42,-5,.6);b.add(modal(1175,BLADE,1.6),.42,-13,.8);return b,-9,1.
    if k=='summonRare': b.add(swoosh(.42,up(400,6500,1.3),bell(.98,2.4,20),.7),0,-5,.15);b.add(kick(150,55,.03,.2,2.5),.4,-1);b.add(modal(1318.5,BLADE,1.3),.4,-7,.8);b.add(modal(659.3,PLATE,.9),.4,-9,.7);b.add(smp(HT('glass_hit_02'),.8,.12,2000),.4,-14,.6);return b,-12,1.
    if k=='summonSec': b.add(swoosh(.42,up(140,3800,1.6),bell(.99,2.6,25),.9),0,-3,.1);t=T(.4);b.add(fade(sat(np.sin(2*np.pi*np.cumsum(41*2**(t/.4*1.3))/R)*(t/.4)**1.8,2),.01,.008),0,-4);cine(b,.4,1.6,1);b.add(brass([55,82.4,110,164.8,220,261.6],.75,3000,.012,.7),.4,-4,.55);b.add(modal(880,BLADE,2.),.4,-14,.9);b.add(modal(44,DRUM,1.3),.4,-4);return b,-7.5,1.2
    if k=='turnstart': # 太鼓ふたつ
        for at,g,f in((0,-7,74),(.17,0,62)): b.add(modal(f,DRUM,.75),at,g+1,.3);b.add(kick(180,f*.9,.02,.2,2.6),at,g-1,.1);b.add(smp(HT('wood_hit_02'),.55,.12,80,3200,drive=1.8),at,g-6,.5);b.add(snap(2,2000,7000),at,g-14,.4)
        b.add(modal(392,PLATE,1.8),.17,-17,.8);return b,-10,1.1
    if k=='turnover': b.add(modal(56,DRUM,.7),0,0,.3);b.add(kick(130,48,.025,.2,2.2),0,-1);b.add(smp(HT('wood_hit_02'),.45,.12,60,1800,drive=1.5),0,-7,.5);return b,-14,1.
    if k=='finish': cine(b,0,2.1,2);t=T(1.5);b.add(fade(sat(np.sin(2*np.pi*np.cumsum(26+62*np.exp(-t/.35))/R)*np.exp(-t/.5),2.4),.002,.05),0,0);b.add(smp(HT('glass_breaking_06'),.5,.6,400,10000,drive=1.5),.02,-9,.7);b.add(brass([36.7,55,73.4,110,146.8],1.0,1500,.03,.8),.02,-4,.5);b.add(smp(HT('rock_breaking_02'),.5,.7,150,4500),.03,-9,.6);b.add(swoosh(.9,up(5000,300),lambda p:np.exp(-p*4),1.),0,-10,.5);return b,-5,1.4
    if k=='win':
        for at,f,d,g in((0,[116.5,174.6,233.1,293.7,349.2],.17,-3),(.24,[130.8,196,261.6,329.6,392],.17,-2),(.48,[73.4,146.8,220,293.7,370,440,587.3],1.1,0)):
            b.add(brass(f,d,6000,.012,.6 if d>1 else .12),at,g,.45);b.add(kick(170,58,.022,.2,2.8),at,g+1);b.add(modal(64,DRUM,.6),at,g-3,.3);b.add(smp(HT('wood_hit_02'),.6,.1,80,4000,drive=2),at,g-8,.4)
        b.add(swoosh(1.3,lambda p:7500,lambda p:np.exp(-p*4.2),.8),.48,-14,.5);b.add(modal(1174.7,BLADE,2.),.48,-17,.8);return b,-9,1.3
    if k=='lose':
        b.add(brass([110,146.8,174.6,220],.42,2400,.03,.3),0,-2,.6);b.add(brass([87.3,116.5,146.8,174.6,233.1],1.1,1900,.04,.9),.46,1,.7)
        for at in(0,.46): b.add(kick(120,42,.03,.35,2.4),at,0,.1);b.add(modal(46,DRUM,1.),at,-2,.4)
        return b,-10,1.4
NAMES='click pick draw don attach summon swing attack hit guard block counter ko trigger reveal summonRare summonSec turnstart turnover finish win lose'.split()
def render(k,style):
    global rng
    rng=np.random.default_rng(100+NAMES.index(k));b,t,room=make(k);return master(b,t,style,room)
