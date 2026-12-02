"""Build missed.enc for the Collateral Builder's "Missed & follow-ups" tab.

Usage: python3 build_missed.py SOQL_RESULT.json KEY_B64 OUT.enc

SOQL_RESULT.json is the Salesforce answer ({"totalSize", "done", "records"}) to:
  SELECT Id, Name, OwnerId, Owner.Name, Owner.Email, Owner.Manager.Name, StageName, Days_in_Current_Stage__c,
  LastActivityDate, Times_Rescheduled__c, Demo_Set_Date__c, Date_Held__c, Last_Call_Date__c,
  Scheduled_FOR__c, Rescheduled_FOR__c FROM Opportunity WHERE IsClosed = false
  AND Owner.ManagerId IN ('005Jw00000uxwMHIAY','005Jw00000IzcVpIAJ')
  AND (StageName IN ('Missed (Actively Rescheduling)','Following Up','Follow-up Missed','On Hold - Interested')
   OR (StageName = 'Demo Scheduled' AND ((Rescheduled_FOR__c != null AND Rescheduled_FOR__c < TODAY)
   OR (Rescheduled_FOR__c = null AND Scheduled_FOR__c < TODAY))))
  ORDER BY Days_in_Current_Stage__c DESC LIMIT 2000

KEY_B64 is collateral_pipeline_key from the Cold Call Hub sheet's Resources tab.
Output format matches pipeline.enc: 12-byte IV + AES-GCM(gzip(JSON)).
"""
import base64, datetime, gzip, json, os, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

src, key_b64, out = sys.argv[1], sys.argv[2], sys.argv[3]
d = json.load(open(src))
if isinstance(d, dict) and "structuredContent" in d:
    d = d["structuredContent"]
if not d.get("done", True):
    sys.exit("Salesforce answer is incomplete (done=false); nothing written.")
recs = d["records"]

def i(v):
    return None if v is None else int(round(float(v)))

rows = []
for r in recs:
    o = r.get("Owner") or {}
    m = o.get("Manager") or {}
    rows.append([
        r["Id"], r.get("Name") or "", o.get("Name") or "", m.get("Name") or "",
        r.get("StageName") or "", i(r.get("Days_in_Current_Stage__c")),
        i(r.get("Times_Rescheduled__c")) or 0, r.get("Demo_Set_Date__c") or "",
        r.get("Date_Held__c") or "", r.get("Last_Call_Date__c") or "",
        (r.get("Scheduled_FOR__c") or "")[:10], (r.get("Rescheduled_FOR__c") or "")[:10],
        r.get("OwnerId") or "", (o.get("Email") or "").lower(),
    ])

now = datetime.datetime.now(datetime.timezone.utc)
payload = {"asOf": now.isoformat(timespec="minutes"),
           "cols": ["id", "opp", "rep", "mgr", "stage", "days", "resched", "demoSet", "held", "lastCall", "schedFor", "reschedFor", "ownerId", "email"],
           "rows": rows}
raw = gzip.compress(json.dumps(payload, separators=(",", ":")).encode())
iv = os.urandom(12)
ct = AESGCM(base64.b64decode(key_b64.strip())).encrypt(iv, raw, None)
open(out, "wb").write(iv + ct)
print(f"{len(rows)} opportunities written to {out}")
