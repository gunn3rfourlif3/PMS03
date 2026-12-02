import csv, re
# entity, phone_a, phone_b, phone_c, email  (as supplied)
rows = [
("PAN-AFRICA POWER SOLUTIONS TRUST","","795063522","","panafricapowersolution@gmail.com"),
("SYMEG TRADING PTY LTD","0114600391","825347204","27825347204","thinus@symegtrading.com"),
("SUNNYSHORE TRADE & INVEST 103 PTY LTD","0846722116","114835061","+27114835061JAS","indluplace.coj@remotemetering.net"),
("PENDOR PROP (PTY) LTD","0833733464","117884059","27117884059","antgaelcourt@gmail.com"),
("YELLOWSTONE PROP","0","","0","alexa.steele@boostproperty.co.za"),
("ASKWHY CONSULTING CC","","0","0","mpotseng@nchupsattorneys.co.za"),
("MASINGITA TOWERS PTY LTD","","0","0","hdhaler@kji.co.za"),
("OAKLEAF INV HOLDINGS 129 PTY LTD","","117868053","27117868053","dovi@weinprop.co.za"),
("PROPERTIES PTY LTD","0769749416","769749416","27769749416","dovi@weinprop.co.za"),
("SHALIMAR DELIGHTS FORDSBURG CC","","825655040","27825655040","accounts@ibextravels.co.za"),
("SHEFFIELD HOUSE","731970557","","27731970557","caiphus@tsproperty.coza"),
("MURENDENI","118520067","","27118520067",""),
("MACHANZI FAMILY TRUST","","832124259","27832124259","zodwa@lmdgroup.co.za"),
("MAKHETHANI TRUST","0","","0","denga@afrintransit.co.za"),
("NORTHERN PRINTERS CC","083 266-6823","011 477-7027","27114777027","margaret@northernprinters.co.za"),
("SINO AFRICAN PROP PTY LTD","","824824587","27824824587",""),
("F J CIVIL & PLANT HIRE CC","0798652721","112387001","27112387001","Freddie@fje.co.za"),
("SINO AFRICAN PROP PTY LTD","","824824587","27824824587",""),
("BUY & SELL CC","","832412029","27832412029","jesayam@joburg.org.za"),
("BERTRAMS ONE DEVELOPMENT COMPANY","117273500","117273500","2,71173E+13","marym@compeg.com"),
("ELVEY","0825614213","832841110","27832841110","fizio@netactive.co.za"),
("CC","116405143","","27116405143",""),
("LEMAO MANAGEMENT HOLDINGS PTY LTD","","0","0","mashiane@lemao.co.za"),
("BARAJE INV TRADERS CC","","834339738","27834339738","mohamedbane6@gmail.com"),
("MOTRADE 289 PTY LTD","","0","0","nils@intergreen.co.za"),
("FARHAAN PROP INV CC","","822288248","27822288248","debtors@freemo.co.za"),
("ZN PROPERTIES CC","0736325231","824577304","27824577304","phakamamuthwa@gmail.com"),
("NICE ICE CC","0734933144","114937977","27114937977","dinesh@dkmotiram.co.za"),
("BAYJON PTY LTD","","","0","atchong@kirtech.co.za"),
("JADTRONICS S A CC","714829365","0","0",""),
("INTERACTIVE TRADIG 291 PTY LTD","","117847324","27117847324","lizellestrydom6@gmail.com"),
("XIN","","749612357","0",""),
("PICTURES PTY LTD","","726055653","","accounts@wompictures.co.za"),
("DIPULA PROP INV TRUST","","","119118021","utilities@dipula.co.za"),
("COSTA ONE FAMILY TRUST","","0714829356","0",""),
("31 ON ST JAMES HOME OWNERS ASSOCIATION N","","","","info@mmunka.co.za"),
("GILLYN TRADING (PTY) LTD","","","0","creditors@epic.co.za"),
("HOME 812 INV PTY LTD","","","718453926",""),
("OLITZKI PROP HOLDINGS PTY LTD","","837192548","0",""),
("TEACA PROP (PTY) LTD","","","113311852","chrizelle@ophprop.co.za"),
]

ROLE = {"info","admin","accounts","accounting","creditors","debtors","utilities",
        "rentals","sales","enquiries","office","finance","billing"}
# free/consumer mail domains - a company-named address here is still not a published business domain
FREE = {"gmail.com","yahoo.com","hotmail.com","outlook.com","webmail.co.za","netactive.co.za"}

def clean_phone(*ps):
    out=[]
    for p in ps:
        p=(p or "").strip()
        if not p or p=="0": continue
        if "E+" in p: continue                      # Excel-mangled
        d=re.sub(r"\D","",p)
        if len(d)<9: continue
        if d.startswith("27"): d="0"+d[2:]
        if not d.startswith("0"): d="0"+d
        if len(d) in (10,) and d not in out: out.append(d)
    return ";".join(out)

def entity_tokens(name):
    stop={"pty","ltd","cc","trust","the","and","inv","prop","properties","company",
          "holdings","trading","family","group","development","home","owners",
          "association","n","sa","s","a","management","investments","traders","invest"}
    return {t for t in re.findall(r"[a-z]+", name.lower()) if t not in stop and len(t)>2}

seen={}
out=[]
for i,(ent,pa,pb,pc,em) in enumerate(rows,1):
    em=(em or "").strip()
    phone=clean_phone(pa,pb,pc)
    flags=[]
    if em and em!="0":
        local,_,dom=em.lower().partition("@")
        if "." not in dom:
            kind="invalid"; flags.append("malformed domain")
        else:
            base=local.split(".")[0]
            kind = "role" if base in ROLE else "named_individual"
            if kind=="named_individual" and base in {"panafricapowersolution"}:
                kind="role"; flags.append("company-named mailbox, not a person")
            toks=entity_tokens(ent)
            dom_root=dom.split(".")[0]
            match = any(t[:5] in dom_root or dom_root[:5] in t for t in toks) if toks else False
            if dom in FREE:
                flags.append("free/consumer mail domain")
            elif not match:
                flags.append("THIRD-PARTY domain (agent/accountant/bureau, not the entity)")
        if dom.endswith("joburg.org.za"):
            flags.append("CITY OF JOBURG address - municipal employee, do not market to")
        key=em.lower()
        if key in seen:
            flags.append(f"DUPLICATE of row {seen[key]}")
        else:
            seen[key]=i
    else:
        kind="none"; flags.append("no email supplied")

    pname=ent.lower()
    if not any(w in pname for w in ("prop","hous","tower","estate","home","owners","development","court")):
        flags.append("entity name is not obviously property-holding - verify ICP")
    if len(ent.replace(",","").strip())<4 or ent.strip() in ("CC","XIN","MURENDENI"):
        flags.append("entity name truncated/unusable in source data")

    sendable = "NO"
    reason = "municipal-extract provenance: POPIA s15 purpose limitation"
    if kind=="none": reason="no email"
    elif kind=="invalid": reason="address malformed"
    elif kind=="named_individual": reason="named individual (POPIA s69) + provenance"
    out.append({
        "row":i,"entity":ent.replace(",","").strip(),"email":em if em and em!="0" else "",
        "address_type":kind,"phone":phone,
        "sendable_under_play":sendable,"blocking_reason":reason,
        "flags":"; ".join(flags),
    })

with open("jhb-owner-prospects-cleaned.csv","w",newline="",encoding="utf-8") as f:
    w=csv.DictWriter(f,fieldnames=list(out[0].keys()))
    w.writeheader(); w.writerows(out)

from collections import Counter
c=Counter(r["address_type"] for r in out)
print("rows:",len(out))
print("by address type:",dict(c))
print("unique emails:",len(seen))
print("third-party domain:",sum(1 for r in out if "THIRD-PARTY" in r["flags"]))
print("free-mail domain:",sum(1 for r in out if "free/consumer" in r["flags"]))
print("duplicates:",sum(1 for r in out if "DUPLICATE" in r["flags"]))
print("off-ICP flagged:",sum(1 for r in out if "not obviously property-holding" in r["flags"]))
print("usable phones:",sum(1 for r in out if r["phone"]))
