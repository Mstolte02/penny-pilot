import { useState } from 'react';
import { Asset } from 'expo-asset';

import { dailyLimit } from '@/domain/daily-plan';
import { formatMoney } from '@/domain/mobile-finance';

const scene = Asset.fromModule(require('@/assets/flight-deck/scene.png')).uri;
const pilot = Asset.fromModule(require('@/assets/mascot/penny-pilot-cropped.png')).uri;

export function Landing() {
  const [purchase, setPurchase] = useState(40);
  const perDay = dailyLimit(320, 10, null, purchase);
  return <div className="pp-home">
    <title>Penny Pilot | Your daily budget, explained</title>
    <meta name="description" content="Check a purchase, plan for bills and review your spending with Penny Pilot. Start with a pay estimate or import transactions." />
    <style>{styles}</style>
    <header>
      <a href="/" className="pp-logo"><span aria-hidden>✈</span> Penny Pilot</a>
      <a href="/setup" className="pp-login">Sign in ↗</a>
    </header>
    <main>
      <section className="pp-sky" style={{ backgroundImage: 'linear-gradient(105deg,#fffaf0 4%,#fffaf0ca 36%,#fffaf008 85%), url("' + scene + '")' }}>
        <div className="pp-pitch">
          <div className="pp-tag">Everyday budgeting</div>
          <h1>What fits in<br/>your budget<br/><em>today?</em></h1>
          <p>Plan for bills and bigger expenses. See how a purchase changes your daily budget.</p>
          <a className="pp-action" href="/setup">Start my budget <span aria-hidden>→</span></a>
          <small>Sign in with Apple or Google. Bank linking is optional.</small>
        </div>
        <div className="pp-pass">
          <img src={pilot} alt="" />
          <div className="pp-tag">Try an example</div>
          <h2>10 days to payday</h2>
          <p>Start with $380 after bills. Keep $60 for car insurance. That leaves $32 a day.</p>
          <div className="pp-rule" />
          <label htmlFor="dinner">Dinner tonight <strong>{formatMoney(purchase)}</strong></label>
          <input id="dinner" type="range" min="0" max="160" step="5" value={purchase}
            aria-valuetext={formatMoney(purchase)} onChange={event => setPurchase(Number(event.target.value))} />
          <div className="pp-result" aria-live="polite">
            <b>{formatMoney(perDay, 2)}</b> / day
            <small>{formatMoney(320 - purchase)} left for 10 days, including today</small>
          </div>
        </div>
      </section>
      <section className="pp-steps">
        <article><div className="pp-tag">01　Today</div><h2>See the math</h2>
          <p>Enter your take-home pay or import a bank file. See the spending and upcoming costs behind your daily estimate.</p></article>
        <article><div className="pp-tag">02　Bills</div><h2>Plan ahead</h2>
          <p>Review recurring charges and budget a little each month for annual bills. You stay in charge of moving the money.</p></article>
        <article><div className="pp-tag">03　Monthly report</div><h2>Follow each dollar</h2>
          <p>Pick a month, open a category and correct an individual transaction right from the report.</p></article>
      </section>
    </main>
    <footer><span>Penny Pilot</span><a href="/privacy">Privacy policy</a><a href="/setup">Open Penny Pilot ↗</a></footer>
  </div>;
}

const styles = `
.pp-home {height:100dvh;overflow:auto;background:#f8f2e7;color:#172845;font:17px/1.55 Nunito_600SemiBold,system-ui,sans-serif}
.pp-home * {box-sizing:border-box}
.pp-home header,.pp-home footer,.pp-home main{width:min(1200px,92%);margin:auto}
.pp-home header,.pp-home footer,.pp-home label,.pp-home .pp-logo{display:flex;align-items:center;justify-content:space-between;gap:12px}
.pp-home header{padding:22px 0}
.pp-home a{color:inherit;font-family:Nunito_800ExtraBold,system-ui,sans-serif;text-underline-offset:4px}
.pp-home a:focus-visible,.pp-home input:focus-visible{outline:3px solid #3782b6;outline-offset:5px}
.pp-home .pp-logo,.pp-home h1,.pp-home h2,.pp-home b{font:normal 27px/1.08 Fraunces_800ExtraBold,Georgia,serif;text-decoration:none}
.pp-logo span{background:#182d4d;color:#ffd28f;padding:8px;border-radius:50%;line-height:1}
.pp-sky{display:grid;grid-template-columns:1.1fr 1fr;gap:7%;padding:6.5%;background-color:#d5ecf5;background-size:cover;background-position:center bottom;border:1px solid #d7c9b5;border-radius:26px;align-items:center}
.pp-home h1{font-size:clamp(44px,5.8vw,82px);letter-spacing:-.045em;margin:20px 0}
.pp-home em{color:#97441f;font-style:normal}
.pp-tag{font:normal 12px/1.4 Nunito_900Black,system-ui,sans-serif;text-transform:uppercase;letter-spacing:2px;color:#92421e}
.pp-pitch p{font-size:20px;max-width:420px;margin:0 0 26px}
.pp-home .pp-action{display:inline-flex;align-items:center;gap:35px;background:#963f1c;color:white;padding:15px 24px;border-radius:12px;text-decoration:none;box-shadow:0 4px #63260d}
.pp-action:hover{background:#7c3017}
.pp-home small{display:block;font-size:14px;margin-top:16px}
.pp-pass{position:relative;justify-self:center;width:100%;max-width:410px;background:#172b4a;color:#fff9f0;box-shadow:0 16px 32px #182d4d36;outline:1px dashed #e7bc7c92;outline-offset:-8px;border-radius:20px;padding:36px}
.pp-pass img{position:absolute;right:5%;top:-64px;height:128px;max-width:30%;object-fit:contain}
.pp-pass .pp-tag,.pp-pass strong,.pp-result b{color:#ffd18b}
.pp-home h2{margin:21px 0 12px}
.pp-pass p,.pp-steps p{margin:0}
.pp-rule{margin:20px 0;border-top:1px dashed #e7bc7c73}
.pp-home input{width:100%;cursor:pointer;accent-color:#ffbd66;margin:0;height:44px}
.pp-result b{font-size:48px}
.pp-result small{margin-top:4px}
.pp-steps{display:grid;grid-template-columns:repeat(3,1fr);gap:6%;padding:5%}
.pp-home footer{padding:24px 0 36px;border-top:1px solid #d7c9b5;font-size:15px;flex-wrap:wrap}
.pp-home footer span{margin-right:auto}
@media(max-width:820px){
.pp-home .pp-logo{font-size:22px}
.pp-sky,.pp-steps{grid-template-columns:1fr;gap:30px;padding:28px 6%}
.pp-sky{background-position:70% bottom;background-size:cover}
.pp-pitch p{font-size:17px}
.pp-home h1{font-size:clamp(34px,11vw,54px)}
.pp-pass{margin-top:28px;padding:28px 24px;max-width:100%}
.pp-pass img{height:102px;top:-54px}
.pp-home h2{font-size:24px}
.pp-steps{padding-block:40px}
.pp-home footer span{display:none}
}
`;
