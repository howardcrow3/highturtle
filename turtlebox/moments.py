"""Animated product moments for the CeeVee and Golden pages (used by motion.py). Not published (the deploy skips *.py).

Each moment is a small piece of live HTML/SVG drawn in the apps' own style, standing in for a screenshot. It is driven by
the chapter's scroll progress (assets/motion.js):
  --m              0 -> 1 as the section pins and plays
  [data-at]        gets class "on" once --m passes the value (things popping in, stamps, strikes)
  [data-count]     counts from data-from to the value between data-a and data-b, formatted by data-fmt
  [data-type]      types its text between data-a and data-b
  [data-var]       eases the CSS variable it names from 0 to 1 between data-a and data-b
The numbers are the same sample data the app screenshots show (made-up people and companies). Styles are in assets/motion.css.
"""


def bars(items, hi, maxv, minv=0, a=.25, b=.7, fmt="%"):
    out = []
    for i, (label, v) in enumerate(items):
        h = (v - minv) / (maxv - minv)
        cls = " hi" if label == hi else ""
        out.append(f'<div class="bar{cls}" data-var="--grow" data-a="{a + i * .03:.2f}" data-b="{b + i * .03:.2f}" style="--h:{h * 100:.0f}%"><span>{v}{fmt}</span><i></i><b>{label}</b></div>')
    return '<div class="bars">' + "".join(out) + "</div>"


# fan chart (10th-90th percentile band and the median), from the plan screenshot's shape
def fan():
    import math
    xs = [i * 30 for i in range(21)]
    lo = [170 - 4 * i if i < 5 else 150 - (i - 5) * 0.6 for i in range(21)]
    hi = [170 - 9 * i - 0.25 * i * i for i in range(21)]
    med = [170 - 9 * i if i < 5 else 125 - (i - 5) * 0.9 for i in range(21)]
    band = " ".join(f"{x},{y:.0f}" for x, y in zip(xs, hi)) + " " + " ".join(f"{x},{y:.0f}" for x, y in zip(reversed(xs), reversed(lo)))
    medp = "M" + " L".join(f"{x},{y:.0f}" for x, y in zip(xs, med))
    return (f'<svg viewBox="0 0 600 180" style="width:100%;height:auto;display:block" data-var="--d" data-a=".35" data-b=".95">'
            f'<g stroke="var(--grid)" stroke-width="1">' + "".join(f'<line x1="0" x2="600" y1="{y}" y2="{y}"/>' for y in (30, 70, 110, 150)) + '</g>'
            f'<polygon class="reveal" points="{band}" fill="#dbe4ee"/>'
            f'<path class="draw" pathLength="1" d="{medp}" fill="none" stroke="#257de0" stroke-width="3" stroke-linecap="round"/></svg>')


MOMENTS = {
    # ------------------------------------------------------------- Golden
    "g-books": '''
<div class="row" style="justify-content:space-between"><span class="k">November 2026 · All accounts</span><span class="pill line">Month</span></div>
<div class="tiles" style="margin-top:14px">
  <div class="tile2"><div class="k">Income</div><div class="big" data-count="18410" data-fmt="$" data-a=".05" data-b=".55">$0</div></div>
  <div class="tile2"><div class="k">Spending</div><div class="big" data-count="4637" data-fmt="$" data-a=".1" data-b=".6">$0</div></div>
  <div class="tile2" style="background:var(--accent-soft)"><div class="k">Kept</div><div class="big" data-count="13774" data-fmt="$" data-a=".15" data-b=".65">$0</div></div>
</div>
<div style="margin-top:16px" data-var="--d" data-a=".2" data-b=".7"><div class="row" style="justify-content:space-between"><span class="k">You kept</span><b data-count="75" data-fmt="%" data-a=".2" data-b=".7">0%</b></div><div class="meter" style="margin-top:6px;--fill:75%"><i></i></div></div>
<div class="k" style="margin-top:18px">What stands out</div>
<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">
  <span class="pill gold" data-at=".55">Groceries $134 over budget</span>
  <span class="pill line" data-at=".65">Utilities up $70 on September</span>
  <span class="pill ok" data-at=".75">Kept 74% in October</span>
</div>''',
    "g-counted": '''
<div class="row" style="justify-content:space-between"><span class="k">Imported: Visa card, November (CSV and OFX)</span><span class="pill ok pop" data-at=".8">Balance matches statement ✓</span></div>
<div style="margin-top:10px">
  <div class="txn" data-at=".05"><span class="d">Nov 28</span><span>Safeway #1432</span><span class="pill line">Groceries</span><span class="amt">−$107.40</span></div>
  <div class="txn dupe" data-at=".38"><span class="d">Nov 28</span><span>SAFEWAY 1432 <small class="k">(OFX copy)</small></span><span class="pill warn pop" data-at=".42">Counted once</span><span class="amt">−$107.40</span></div>
  <div class="txn" data-at=".15"><span class="d">Nov 26</span><span>Trader Joe's #188</span><span class="pill line">Groceries</span><span class="amt">−$52.94</span></div>
  <div class="txn" data-at=".22"><span class="d">Nov 26</span><span>Payment to card ending 4021</span><span class="pill gold pop" data-at=".5">Transfer · not spending</span><span class="amt">−$2,300.00</span></div>
  <div class="txn" data-at=".3"><span class="d">Nov 25</span><span>Client lunch, Cafe Flora</span><span class="pill gold pop" data-at=".6">Business meals</span><span class="amt">−$51.95</span></div>
</div>''',
    "g-last": f'''
<div class="row" style="gap:clamp(16px,4cqw,34px);align-items:center">
  <div class="m-gauge" data-var="--g" data-a=".05" data-b=".6"><svg viewBox="0 0 120 120"><circle class="ring-bg" cx="60" cy="60" r="50"/><circle class="ring" cx="60" cy="60" r="50" style="--len:{2*3.14159*50*0.89:.1f}"/></svg><div class="val big" data-count="89" data-fmt="%" data-a=".05" data-b=".6">0%</div></div>
  <div><div class="k">Chance the money lasts to 95</div><div style="font-size:clamp(18px,3.6cqw,28px);font-weight:600;letter-spacing:-.02em;margin-top:6px">On track</div>
  <div class="k" style="margin-top:8px">400 market paths drawn from history</div><span class="pill ok pop" data-at=".62" style="margin-top:12px">Backtested since 1928</span></div>
</div>
<div style="margin-top:18px">{fan()}</div>
<div class="row k" style="justify-content:space-between;margin-top:6px"><span>2027</span><span>Middle outcome <b data-count="2683812" data-fmt="$M" data-a=".4" data-b=".95">$0</b> at 95</span><span>2067</span></div>''',
    "g-retire": '''
<div class="row" style="justify-content:space-between;align-items:flex-start"><div><div class="k">Earliest age that works in 85% of trials</div>
<div class="big" style="font-size:clamp(40px,11cqw,84px);margin-top:6px">Retire at <span data-count="63" data-from="56" data-a=".2" data-b=".8">56</span></div></div>
<span class="pill gold pop" data-at=".8">About $81,500 a year is safe</span></div>
<div style="margin-top:18px">''' + bars([(56, 42), (57, 54), (58, 63), (59, 70), (60, 76), (61, 79), (62, 85), (63, 89)], 63, 100, 0) + "</div>",
    "g-whatif": '''
<div class="bubble me" style="display:block;width:max-content"><span data-type="What if Sam retires at 58?" data-a=".02" data-b=".3"></span></div>
<div class="k" style="margin-top:18px" data-at=".33">Golden ran the plan with and without the change</div>
<div class="row" style="margin-top:10px;gap:clamp(14px,4cqw,40px);align-items:flex-end" data-at=".36">
  <div><div class="k">Now</div><div class="big" style="font-size:clamp(40px,12cqw,92px)">89%</div></div>
  <div style="font-size:clamp(24px,6cqw,48px);color:var(--body);padding-bottom:.3em">→</div>
  <div><div class="k">With the change</div><div class="big" style="font-size:clamp(40px,12cqw,92px);color:#8f3b2a" data-count="84" data-from="89" data-fmt="%" data-a=".45" data-b=".8">89%</div></div>
</div>
<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px"><span class="pill warn pop" data-at=".82">Down 5 points · close, worth a look</span><span class="btn-mini ink pop" data-at=".9">Save as scenario</span></div>''',
    "g-ss": '''
<div class="row" style="justify-content:space-between;align-items:flex-start"><div><div class="k">When to claim Social Security · chance the plan works</div>
<div class="big" style="font-size:clamp(30px,7.5cqw,58px);margin-top:6px">Claim at 67</div></div><span class="pill gold pop" data-at=".85">Most left for heirs: $3.51M</span></div>
<div style="margin-top:18px">''' + bars([(62, 82), (63, 82), (64, 84), (65, 86), (66, 87), (67, 89), (68, 91), (69, 93), (70, 93)], 67, 100, 60) + "</div>",
    "g-tax": '''
<div class="k">Roth conversions · left for heirs, after tax</div>
<div class="big" style="font-size:clamp(28px,7cqw,54px);margin:6px 0 14px">+<span data-count="203691" data-fmt="$" data-a=".45" data-b=".9">$0</span> for heirs</div>
<div class="hbars">
  <div class="hb" data-var="--grow" data-a=".05" data-b=".5" style="--w:84%"><span>No conversions</span><i></i><em>$3.51M</em></div>
  <div class="hb hi" data-var="--grow" data-a=".1" data-b=".55" style="--w:100%"><span>Fill the 12% bracket</span><i></i><em>$3.71M</em></div>
  <div class="hb" data-var="--grow" data-a=".15" data-b=".6" style="--w:78%"><span>Fill the 22% bracket</span><i></i><em>$3.37M</em></div>
  <div class="hb" data-var="--grow" data-a=".2" data-b=".65" style="--w:72%"><span>Fill the 24% bracket</span><i></i><em>$3.26M</em></div>
  <div class="hb" data-var="--grow" data-a=".25" data-b=".7" style="--w:82%"><span>Stay under the Medicare surcharge</span><i></i><em>$3.47M</em></div>
</div>''',
    "g-flow": '''
<div class="row" style="justify-content:space-between"><span class="k">Where the money goes · 2026, age 54</span><span class="pill ok pop" data-at=".8">On track: works in 89% of futures</span></div>
<svg class="flow" viewBox="0 0 600 260" style="width:100%;height:auto;display:block;margin-top:12px" data-var="--d" data-a=".05" data-b=".75"><rect x="0" y="20" width="14" height="210" rx="3" fill="#3f6b4a"/><g style="transform-box:fill-box;transform-origin:0 50%;transform:scaleX(var(--d,0))"><path d="M14,20 C300,20 300,4 566,4 L566,89 C300,89 300,105 14,105 Z" fill="#cfd9cc" opacity=".85"/><path d="M14,105 C300,105 300,120 566,120 L566,161 C300,161 300,146 14,146 Z" fill="#e9cfc6" opacity=".85"/><path d="M14,146 C300,146 300,176 566,176 L566,260 C300,260 300,230 14,230 Z" fill="#d8e4d4" opacity=".85"/></g><rect x="566" y="4" width="14" height="85" rx="3" fill="#1c1c1c" data-at=".55"/><text x="560" y="52" text-anchor="end" font-size="15" font-weight="600" fill="#1c1c1c" data-at=".6">Living</text><rect x="566" y="120" width="14" height="41" rx="3" fill="#8f3b2a" data-at=".6"/><text x="560" y="146" text-anchor="end" font-size="15" font-weight="600" fill="#8f3b2a" data-at=".65">Taxes</text><rect x="566" y="176" width="14" height="84" rx="3" fill="#3f6b4a" data-at=".65"/><text x="560" y="223" text-anchor="end" font-size="15" font-weight="600" fill="#3f6b4a" data-at=".7">Saved</text><text x="22" y="130" font-size="15" font-weight="600" fill="#1c1c1c">Wages and business</text></svg>
<div class="row" style="justify-content:space-between;margin-top:10px;font-size:clamp(11px,2cqw,14px)">
  <div><div class="k">Money in</div><b data-count="240000" data-fmt="$" data-a=".05" data-b=".6">$0</b> wages and business</div>
  <div style="text-align:right"><div class="k">Money out</div>Living <b data-count="97200" data-fmt="$" data-a=".3" data-b=".75">$0</b> · Taxes <b data-count="46619" data-fmt="$" data-a=".35" data-b=".8">$0</b> · Saved <b data-count="96181" data-fmt="$" data-a=".4" data-b=".85">$0</b></div>
</div>''',
    "g-biz": '''
<div class="row" style="justify-content:space-between"><div class="seg" data-var="--seg" data-a=".1" data-b=".35"><i></i><span>Personal</span><span class="cur">Business</span><span>All</span></div><span class="pill line">2026</span></div>
<div class="tile2" style="margin-top:16px;background:var(--accent-soft)"><div class="k">Quarterly estimated tax · payment 4 of 4 due Jan 15</div>
<div class="big" style="font-size:clamp(34px,9cqw,70px);margin-top:6px" data-count="12397" data-fmt="$" data-a=".2" data-b=".7">$0</div>
<div class="k" style="margin-top:4px">$19,597 for the year · $7,200 already paid</div></div>
<div class="k" style="margin-top:16px">Schedule C, 2026</div>
<div class="txn" data-at=".45"><span class="d">Line 1</span><span>Gross receipts</span><span></span><span class="amt">$67,739</span></div>
<div class="txn" data-at=".52"><span class="d">Line 24b</span><span>Deductible meals (half of $362)</span><span></span><span class="amt">$181</span></div>
<div class="txn" data-at=".6" style="border:0"><span class="d">Line 31</span><b>Net profit</b><span></span><b class="amt" data-count="63025" data-fmt="$" data-a=".6" data-b=".9">$0</b></div>''',
    # ------------------------------------------------------------- CeeVee
    "c-fit": '''
<div class="row" style="justify-content:space-between;margin-bottom:12px"><span class="k">New this morning · 4 jobs</span><span class="pill line">All job types</span></div>
<div class="job" data-at=".02"><div><h4>Senior Product Manager, Billing</h4><div class="co">Harbor Analytics · Remote (US)</div></div><span class="pill ink pop" data-at=".18">Strong</span>
  <div class="why" data-type="Title matches senior product manager, remote; mentions billing, pricing and SQL." data-a=".2" data-b=".42"></div></div>
<div class="job" data-at=".06"><div><h4>Group Product Manager, Payments</h4><div class="co">Fernway · Seattle, WA</div></div><span class="pill ink pop" data-at=".42">Strong</span>
  <div class="why" data-type="Payments lead role; you know two people there." data-a=".44" data-b=".58"></div></div>
<div class="job" data-at=".1"><div><h4>Senior PM, Pricing and Packaging</h4><div class="co">Cobalt Cloud · Bellevue, WA</div></div><span class="pill gold pop" data-at=".58">Possible</span>
  <div class="why" data-type="Strong pricing match, but on-site in Bellevue." data-a=".6" data-b=".72"></div></div>
<div class="job" data-at=".14"><div><h4>Director of Product, Payments Platform</h4><div class="co">Quillpay · San Francisco, CA</div></div><span class="pill line pop" data-at=".72">Skip</span>
  <div class="why" data-type="Breaks your rule: remote only." data-a=".74" data-b=".86"></div></div>''',
    "c-search": '''
<div class="notice pop" data-at=".62" style="margin-bottom:16px"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#d4a853" stroke-width="2.2"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M13.7 20a2 2 0 0 1-3.4 0"/></svg><span><b>3 new jobs</b> at companies you follow · Harbor Analytics, Fernway, Ledgerly</span></div>
<div class="k" style="margin-bottom:8px">Job types</div>
<div class="appr" data-at=".02"><div><b>Product manager, payments</b><br><small>Senior or Group PM · payments, billing · Remote or Seattle · at least $140,000</small></div><span class="toggle" data-at=".12" style="opacity:1;transform:none"></span></div>
<div class="appr" data-at=".06"><div><b>Product lead, fintech</b><br><small>Principal PM · fintech, banking · New York or Remote · at least $150,000</small></div><span class="toggle" data-at=".24" style="opacity:1;transform:none"></span></div>
<div class="appr" data-at=".1"><div><b>Pricing and packaging</b><br><small>Senior PM · pricing, monetization · Remote only · at least $140,000</small></div><span class="toggle" data-at=".36" style="opacity:1;transform:none"></span></div>
<div class="row" style="margin-top:14px;gap:8px;flex-wrap:wrap"><span class="pill gold pop" data-at=".46">Remote only</span><span class="pill gold pop" data-at=".5">At least $140,000</span><span class="pill line pop" data-at=".54">Searching every 4 hours</span></div>''',
    "c-tailor": '''
<div class="row" style="justify-content:space-between;margin-bottom:12px"><div><div class="k">Your tailored resume · Harbor Analytics</div><b style="font-size:clamp(14px,2.6cqw,19px)">Senior Product Manager, Billing</b></div><span class="pill ok pop" data-at=".85">0 things invented</span></div>
<div class="line-old" data-at=".15" style="opacity:1;transform:none"><s>Product manager with eight years in payments and billing software. I turn messy customer problems into shipped products.</s></div>
<div class="line-new" data-at=".28">Product manager with eight years in payments and billing software. I led invoicing and pricing work for 40,000 small businesses.</div>
<div class="line-old" data-at=".45" style="opacity:1;transform:none;margin-top:8px"><s>Launched usage-based pricing in one quarter, adding $3.2M in annual revenue.</s></div>
<div class="line-new" data-at=".58">Launched usage-based pricing in one quarter, adding $3.2M in annual revenue. Worked with finance on SQL reporting.</div>
<div class="row" style="margin-top:14px;gap:8px;flex-wrap:wrap"><span class="pill warn pop" data-at=".72">Asked for, not in your profile: SQL. Only add it if you have it</span><span class="btn-mini ink pop" data-at=".8">Accept all and save</span></div>''',
    "c-words": '''
<div class="row" style="justify-content:space-between"><b style="font-size:clamp(14px,2.6cqw,19px)">Cover letter for Harbor Analytics</b><span class="pill line">version <span data-count="4" data-from="3" data-a=".55" data-b=".6">3</span></span></div>
<div style="margin-top:12px;padding:clamp(12px,2.6cqw,20px);border-radius:12px;box-shadow:inset 0 0 0 1px var(--line);background:#fffefb;font-size:clamp(12px,2.2cqw,15.5px);line-height:1.6">
  <p style="margin:0 0 10px">Dear Hiring Team at Harbor Analytics,</p>
  <p class="line-old" data-at=".45" style="opacity:1;transform:none;padding:0;background:none"><s>I am writing about the Senior Product Manager, Billing role. For the last three years at Northwind Billing I have owned invoicing for 40,000 small businesses, and the work you describe is the work I enjoy most.</s></p>
  <p class="line-new" data-at=".55" style="margin:8px 0 0">Making billing clear for customers and dependable for finance is the work I enjoy most, and I've done it for 40,000 small businesses at Northwind.</p>
</div>
<div class="k" style="margin-top:14px">Ask for a change</div>
<div style="margin-top:6px;padding:10px 14px;border-radius:10px;box-shadow:inset 0 0 0 1px var(--ink);font-size:clamp(12px,2.2cqw,15px)"><span data-type="Make the opening shorter and warmer" data-a=".08" data-b=".35"></span></div>
<div class="row" style="margin-top:12px;gap:8px"><span class="btn-mini ink pop" data-at=".38">Make the change</span><span class="btn-mini pop" data-at=".7">Undo</span><span class="btn-mini pop" data-at=".74">Save as PDF</span></div>''',
    "c-approve": '''
<div class="row" style="justify-content:space-between;margin-bottom:12px"><b style="font-size:clamp(14px,2.8cqw,20px)">Waiting on you</b><span class="pill ink"><span data-count="0" data-from="3" data-a=".3" data-b=".85">3</span></span></div>
<div class="appr" data-at=".35"><div>Fill in the application for <b>Harbor Analytics</b><br><small>Every field filled from your profile · resume and cover letter attached · stopped before Submit</small></div><div class="st btns"><span class="btn-mini ink">Approve</span></div><span class="sent pill ok">Submitted ✓</span></div>
<div class="appr" data-at=".55"><div>Send reply to <b>Priya Nair</b>, Lumen Health<br><small>Confirm Thursday 2:00 PM</small></div><div class="st btns"><span class="btn-mini ink">Approve</span></div><span class="sent pill ok">Sent ✓</span></div>
<div class="appr" data-at=".75"><div>Reply to <b>Marcus Webb</b>, Stackhouse<br><small>Ask for a day to decide on the offer</small></div><div class="st btns"><span class="btn-mini ink">Approve</span></div><span class="sent pill ok">Sent ✓</span></div>
<div class="k" style="margin-top:14px">Nothing goes out in your name until you approve it.</div>''',
    "c-replies": '''
<div class="notice pop" data-at=".04"><span class="avatar" style="background:#d4a853;color:#1c1c1c">PN</span><span><b>Priya Nair, Lumen Health</b><br>Interview invitation: Product Manager, Subscriptions</span></div>
<div class="status" data-at=".3" style="margin-top:16px"><span class="k">Application</span><b>Lumen Health · PM, Subscriptions</b><span class="pill line from">Applied</span><span class="pill ink pop" data-at=".36">Interview</span></div>
<div class="cal" data-at=".45" style="margin-top:14px"><div class="day"><small>THU</small><b>3</b></div><div><b>Interview · 45 minutes</b><br><span class="k">Thursday 2:00 PM Pacific</span></div><span class="btn-mini ink">Add to calendar</span></div>
<div class="k" style="margin-top:14px">Drafted reply</div>
<div class="bubble ai" style="display:block;max-width:100%;margin-top:6px"><span data-type="Hi Priya, thank you for the invitation. Thursday at 2:00 PM Pacific works well for me. I look forward to talking about the Subscriptions role." data-a=".55" data-b=".95"></span></div>''',
    "c-network": '''
<div class="row" style="justify-content:space-between"><div><div class="k">People you know at</div><b style="font-size:clamp(16px,3.2cqw,24px)">Harbor Analytics</b></div><span class="pill ink">Strong fit</span></div>
<svg viewBox="0 0 600 120" style="width:100%;height:auto;display:block;margin:8px 0" data-var="--d" data-a=".12" data-b=".45"><path class="netline draw" pathLength="1" d="M60,60 C200,0 260,0 300,60"/><path class="netline draw" pathLength="1" d="M300,60 C340,120 420,120 540,60"/>
<circle cx="60" cy="60" r="26" fill="#1c1c1c"/><text x="60" y="66" text-anchor="middle" fill="#f7f3ea" font-size="17" font-weight="600">You</text>
<circle cx="300" cy="60" r="26" fill="#d4a853"/><text x="300" y="66" text-anchor="middle" font-size="17" font-weight="600">EP</text>
<circle cx="540" cy="60" r="26" fill="#e2d9c6"/><text x="540" y="66" text-anchor="middle" font-size="17" font-weight="600">TN</text></svg>
<div class="row" style="justify-content:space-between;font-size:clamp(11px,2cqw,14px)"><div data-at=".3"><b>Elena Petrova</b> · Close<br><span class="k">Staff Engineer</span></div><div data-at=".4" style="text-align:right"><b>Tom Nguyen</b> · Warm<br><span class="k">Product Manager</span></div></div>
<div class="bubble ai" style="display:block;max-width:100%;margin-top:14px"><span data-type="Hi Elena, I'm applying for the Senior PM, Billing role on your team. Would you be open to a quick chat or a referral?" data-a=".5" data-b=".9"></span></div>
<div class="row" style="margin-top:12px;gap:8px"><span class="btn-mini ink pop" data-at=".9">Ask for a referral</span><span class="btn-mini pop" data-at=".92">Ask for a chat</span></div>''',
    "c-local": '''
<div class="row" style="justify-content:space-between"><span class="k">Chat</span><span class="pill ok">On this computer</span></div>
<div style="display:flex;flex-direction:column;gap:12px;margin-top:14px">
<div class="bubble me"><span data-type="Which jobs match me best?" data-a=".02" data-b=".2"></span></div>
<div class="bubble ai" data-at=".22"><span data-type="Three look strongest. Senior Product Manager, Billing at Harbor Analytics scores 92%, and you know two people there. Group Product Manager, Payments at Fernway is next at 88%. Product Lead, Checkout at Tidepool Commerce is 84%." data-a=".24" data-b=".7"></span></div>
</div>
<div style="margin-top:18px" data-var="--d" data-a=".7" data-b=".95"><div class="row k" style="justify-content:space-between"><span>AI model · runs on your computer · 2.5 GB, one download</span><b data-count="100" data-fmt="%" data-a=".7" data-b=".95">0%</b></div><div class="modelbar" style="margin-top:6px"><i></i></div></div>''',
}
