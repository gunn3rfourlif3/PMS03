import csv
# (manager, email, entity_managed, evidence, icp)
A = [
("Weinprop","dovi@weinprop.co.za","OAKLEAF INV HOLDINGS 129 PTY LTD; PROPERTIES PTY LTD",
 "Same contact appears for TWO different owner entities - managing agent acting for multiple owners. Strongest signal in the list.",
 "LIKELY FIT - verify unit count","HIGH"),
("OPH Prop / Olitzki Property Holdings","chrizelle@ophprop.co.za","TEACA PROP (PTY) LTD",
 "Manages a third-party entity; OLITZKI PROP HOLDINGS also appears as its own row, so owner and manager both.",
 "VERIFY SIZE - may exceed the 15-120 band","HIGH"),
("Boost Property","alexa.steele@boostproperty.co.za","YELLOWSTONE PROP",
 "Property-management domain on a third-party owner entity.",
 "LIKELY FIT - verify unit count","MEDIUM"),
("TS Property","caiphus@tsproperty.coza","SHEFFIELD HOUSE",
 "Property-management domain on a single named building. NOTE: address is malformed (missing dot) - likely tsproperty.co.za, must be confirmed.",
 "LIKELY FIT - verify unit count","MEDIUM"),
("Mmunka","info@mmunka.co.za","31 ON ST JAMES HOME OWNERS ASSOCIATION",
 "Role mailbox acting for an HOA - managing agent for a sectional-title / HOA scheme.",
 "DIFFERENT PRODUCT - HOA levies, not rental management","MEDIUM"),
("LMD Group","zodwa@lmdgroup.co.za","MACHANZI FAMILY TRUST",
 "Group domain on a third-party trust. Sector not established from the data.",
 "VERIFY - may not be property at all","LOW"),
("Lemao Management Holdings","mashiane@lemao.co.za","LEMAO MANAGEMENT HOLDINGS PTY LTD",
 "Entity is itself a management holdings company; address is its own domain.",
 "VERIFY - 'management' may not mean property management","LOW"),
("Dipula Income Fund","utilities@dipula.co.za","DIPULA PROP INV TRUST",
 "JSE-listed REIT, in-house managed. Role mailbox is the utilities desk.",
 "DISQUALIFY - far above the 15-120 band, in-house systems","HIGH"),
("Indluplace Properties","indluplace.coj@remotemetering.net","SUNNYSHORE TRADE & INVEST 103 PTY LTD",
 "Listed residential REIT, reached via Remote Metering Solutions (a third-party metering bureau, not an agency).",
 "DISQUALIFY - above the band; and the address belongs to the bureau","HIGH"),
]
with open("jhb-agencies-extracted.csv","w",newline="",encoding="utf-8") as f:
    w=csv.writer(f)
    w.writerow(["managing_agent","email","entity_managed","why_classified_as_agency",
                "icp_verdict_vs_audit_play","confidence"])
    w.writerows(A)

NOT = [
("Nchups Attorneys","mpotseng@nchupsattorneys.co.za","ASKWHY CONSULTING CC","law firm"),
("Ibex Travels","accounts@ibextravels.co.za","SHALIMAR DELIGHTS FORDSBURG CC","travel agency"),
("Northern Printers","margaret@northernprinters.co.za","NORTHERN PRINTERS CC","printer"),
("DK Motiram","dinesh@dkmotiram.co.za","NICE ICE CC","unrelated trading"),
("Netactive (consumer ISP)","fizio@netactive.co.za","ELVEY","consumer mailbox"),
("Kirtech","atchong@kirtech.co.za","BAYJON PTY LTD","technology"),
("Freemo","debtors@freemo.co.za","FARHAAN PROP INV CC","debtors desk, sector unknown"),
("Epic","creditors@epic.co.za","GILLYN TRADING (PTY) LTD","creditors desk, sector unknown"),
("Intergreen","nils@intergreen.co.za","MOTRADE 289 PTY LTD","sector unknown"),
("Compeg","marym@compeg.com","BERTRAMS ONE DEVELOPMENT COMPANY","sector unknown"),
("Afrintransit","denga@afrintransit.co.za","MAKHETHANI TRUST","transport"),
("Symeg Trading","thinus@symegtrading.com","SYMEG TRADING PTY LTD","trading"),
("FJE","Freddie@fje.co.za","F J CIVIL & PLANT HIRE CC","civil / plant hire"),
("KJI","hdhaler@kji.co.za","MASINGITA TOWERS PTY LTD","sector unknown"),
("City of Johannesburg","jesayam@joburg.org.za","BUY & SELL CC","MUNICIPAL EMPLOYEE - do not market to"),
]
with open("jhb-not-agencies.csv","w",newline="",encoding="utf-8") as f:
    w=csv.writer(f)
    w.writerow(["domain_owner","email","entity_on_row","what_it_actually_is"])
    w.writerows(NOT)
print("agencies:",len(A)," not-agencies:",len(NOT))
print("worth contacting (LIKELY FIT):",sum(1 for r in A if r[4].startswith("LIKELY")))
