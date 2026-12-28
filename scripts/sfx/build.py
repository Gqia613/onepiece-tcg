# 操作音（public/sfx/*.m4a）を作る。使い方: python3 scripts/sfx/build.py <素材フォルダ> <出力フォルダ> [名前...]
# 素材フォルダには public/sfx/README.md の素材集を 44.1kHz・16bit・モノラルの wav にして、
# 「casino__card-slide-4.wav」のように <集名>__<元の名前>.wav で置く（集名: casino / ui / rpg / hit）。要 numpy と macOS の afconvert。
import os,subprocess,sys,wave
sys.dont_write_bytecode=True
import dry,parts
# 音ごとに、どの組を使うか（2026-12-28 に試聴して決めた）
PICK=dict(click='heavy',pick='dry',draw='sharp',don='dry',attach='dry',summon='heavy',attack='dry',swing='dry',hit='dry',guard='heavy',block='heavy',
    counter='heavy',ko='sharp',turnstart='dry',turnover='dry',reveal='heavy',trigger='heavy',summonRare='dry',summonSec='dry',finish='heavy',win='heavy',lose='heavy')
def build(k,out):
    x=dry.render(k) if PICK[k]=='dry' else parts.render(k,PICK[k]);p=os.path.join(out,k)
    w=wave.open(p+'.wav','wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(parts.R);w.writeframes((x.T*32767).astype('<i2').tobytes());w.close()
    subprocess.run(['afconvert','-f','m4af','-d','aac','-b','128000',p+'.wav',p+'.m4a'],check=True);os.remove(p+'.wav');print(k,PICK[k],f'{x.shape[1]/parts.R:.2f}s')
if __name__=='__main__':
    if len(sys.argv)<3: sys.exit('使い方: python3 scripts/sfx/build.py <素材フォルダ> <出力フォルダ> [名前...]')
    os.makedirs(sys.argv[2],exist_ok=True)
    for k in sys.argv[3:] or PICK: build(k,sys.argv[2])
