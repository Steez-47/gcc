// Everyday Rewards (Woolworths): balance, Boosts, and using Rewards on an order.

import { openDialog } from './modal.js';
import { $, call, dollars, el, icon, toast } from './ui.js';

const money = (value) => (value == null ? '—' : `$${value % 1 ? value.toFixed(2) : value}`);

/** `enabled` says whether the shopper has an Everyday Rewards card at all. */
export function createRewards({ trolley, enabled = () => true }) {
  const dialog = $('#rewards');
  let data = null;
  let loading = false;
  let working = false;
  let seen = '';
  let timer = null;
  let current = 'woolworths';

  const signedIn = () => Boolean(trolley.account('woolworths')?.signedIn);
  const waiting = () => (data?.offers ?? []).filter((offer) => !offer.boosted);

  function update() {
    renderButton(current);
    renderDialog();
    trolley.render();
  }

  async function load() {
    if (loading) return;
    loading = true;
    renderDialog();
    try {
      data = await call('rewards');
    } catch (error) {
      data = { signedIn: true, errors: [error.message] };
    }
    loading = false;
    update();
  }

  async function loadCart() {
    try {
      const cart = await call('cartRewards');
      if (data) data.cart = cart;
      update();
    } catch (error) {
      console.warn(`Rewards for this trolley: ${error.message}`);
    }
  }

  /** Called whenever the trolley changes; refreshes once things settle. */
  function sync(retailer) {
    current = retailer;
    if (!enabled()) return;
    if (!signedIn()) {
      if (data) {
        data = null;
        seen = '';
        renderButton(current);
        renderDialog();
      }
      return;
    }
    if (!trolley.settled('woolworths')) return;
    const signature = String(trolley.total('woolworths'));
    if (signature === seen) return;
    seen = signature;
    clearTimeout(timer);
    timer = setTimeout(() => (data?.balance || data?.offers ? loadCart() : load()), 900);
  }

  async function act(task) {
    if (working) return;
    working = true;
    renderDialog();
    trolley.render();
    try {
      await task();
    } catch (error) {
      toast(error.message);
    }
    working = false;
    update();
  }

  const boost = (ids) =>
    act(async () => {
      const result = await call('boostOffers', ids);
      data = result.rewards;
      toast(result.failed ? `${result.boosted} boosted, ${result.failed} could not be.` : `${result.boosted === 1 ? 'Boost' : `${result.boosted} Boosts`} switched on.`);
    });

  const useRewards = (on) =>
    act(async () => {
      data = await call('useRewards', on);
    });

  function renderButton(retailer) {
    current = retailer;
    const slot = $('#rewardsSlot');
    if (retailer !== 'woolworths' || !enabled()) {
      slot.replaceChildren();
      return;
    }
    const dollarsHeld = signedIn() ? data?.balance?.dollars : null;
    const count = signedIn() ? waiting().length : 0;
    const key = `${dollarsHeld}:${count}`;
    if (slot.firstChild && slot.dataset.key === key) return;
    slot.dataset.key = key;
    slot.replaceChildren(
      el('button', { onclick: open, title: 'Everyday Rewards' }, icon('gift'), el('span', {}, dollarsHeld > 0 ? `${money(dollarsHeld)} Rewards` : 'Rewards'), count > 0 && el('em', {}, String(count))),
    );
  }

  function balanceCard(balance) {
    if (!balance) return null;
    const progress = balance.perReward > 0 && balance.points != null ? balance.points / balance.perReward : null;
    return el(
      'div',
      { class: 'balance' },
      el('small', {}, 'Rewards balance'),
      el('strong', {}, money(balance.dollars)),
      balance.readyDollars != null && balance.readyDollars !== balance.dollars && el('p', {}, `${money(balance.readyDollars)} ready to spend`),
      progress != null && el('progress', { max: 1, value: progress }),
      progress != null && el('p', {}, `${balance.points.toLocaleString()} of ${balance.perReward.toLocaleString()} points · ${balance.toGo.toLocaleString()} to your next reward`),
    );
  }

  function offerRow(offer) {
    return el(
      'li',
      {},
      el('div', {}, el('b', {}, offer.title), offer.detail && el('span', {}, offer.detail), offer.ends && el('small', {}, offer.ends)),
      offer.boosted ? el('em', {}, 'Boosted') : el('button', { class: 'solid', disabled: working, onclick: () => boost([offer.id]) }, 'Boost'),
    );
  }

  function content() {
    if (!signedIn()) {
      return [
        el('p', { class: 'note' }, 'Sign in to Woolworths to see your Everyday Rewards balance, switch on Boosts, and use Rewards on an order.'),
        el('button', { class: 'solid', disabled: trolley.isBusy('woolworths'), onclick: () => (dialog.close(), trolley.signIn('woolworths')) }, 'Sign in'),
      ];
    }
    if (!data) return [el('p', { class: 'note' }, 'Loading your Rewards…')];
    const offers = data.offers ?? [];
    return [
      balanceCard(data.balance),
      data.offers && !data.balance && !data.errors.length && el('p', { class: 'note' }, 'No Everyday Rewards balance was found on this account.'),
      data.offers &&
        el(
          'section',
          {},
          el(
            'div',
            { class: 'row between' },
            el('h3', {}, 'Boosts'),
            waiting().length > 1 && el('button', { class: 'plain', disabled: working, onclick: () => boost(waiting().map((offer) => offer.id)) }, `Boost all ${waiting().length}`),
          ),
          offers.length ? el('ul', { class: 'offers' }, offers.map(offerRow)) : el('p', { class: 'note' }, 'No Boosts on offer right now.'),
        ),
      data.errors?.length && el('div', { class: 'warn' }, data.errors.map((error) => el('p', {}, error))),
      el('button', { class: 'plain', disabled: loading, onclick: load }, loading ? 'Loading…' : 'Refresh'),
    ];
  }

  function renderDialog() {
    if (!dialog.open) return;
    const scroll = dialog.querySelector('.db')?.scrollTop ?? 0;
    dialog.replaceChildren(
      el('div', { class: 'dh' }, el('b', {}, 'Everyday Rewards'), el('button', { class: 'close', onclick: () => dialog.close(), 'aria-label': 'Close' }, icon('close'))),
      el('div', { class: 'db' }, content().filter(Boolean)),
    );
    dialog.querySelector('.db').scrollTop = scroll;
  }

  function open() {
    openDialog(dialog);
    renderDialog();
    if (signedIn()) load();
  }

  /** The rewards lines shown under the trolley total. */
  function strip(retailer) {
    const cart = data?.cart;
    if (retailer !== 'woolworths' || !enabled() || !signedIn() || !cart) return null;
    const earns = cart.points > 0 ? `Earns about ${cart.points.toLocaleString()} points` : cart.credits > 0 ? 'Earns Rewards credits' : '';
    const canSpend = cart.spendingCents > 0 || (cart.eligible && cart.maxCents > 0);
    if (!earns && !canSpend) return null;
    const key = [earns, canSpend, cart.spendingCents, cart.maxCents, cart.toPayCents, working].join('|');
    return el(
      'div',
      { class: 'perks', 'data-key': key },
      earns && el('p', {}, icon('gift'), earns),
      canSpend &&
        el(
          'label',
          {},
          el('span', {}, `Use ${dollars(cart.spendingCents || cart.maxCents)} Rewards`),
          el('input', { type: 'checkbox', role: 'switch', checked: cart.spendingCents > 0, disabled: working, onchange: (event) => useRewards(event.target.checked) }),
        ),
      cart.spendingCents > 0 && cart.toPayCents != null && el('p', { class: 'topay' }, `To pay ${dollars(cart.toPayCents)}`),
    );
  }

  /** A short line for the home page, or null when there is nothing to say. */
  function summary(retailer) {
    if (retailer !== 'woolworths' || !enabled() || !signedIn() || !data) return null;
    const held = data.balance?.dollars > 0 ? `${money(data.balance.dollars)} Rewards to spend` : null;
    const count = waiting().length;
    const boosts = count ? `${count} ${count === 1 ? 'Boost' : 'Boosts'} to switch on` : null;
    return [held, boosts].filter(Boolean).join(' · ') || null;
  }

  /** The card setting changed: show or hide everything that needs the card. */
  function refresh() {
    seen = '';
    renderButton(current);
    sync(current);
    trolley.render();
  }

  return { sync, strip, renderButton, summary, open, refresh };
}
