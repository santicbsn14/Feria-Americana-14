import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useWhatsAppOrder } from '../hooks/useWhatsAppOrder';
import { WHATSAPP_NUMBER } from '../data/products';
import { formatPrice, loadLastOrder } from '../lib/checkout';
import type { LastOrder } from '../types';
import { WhatsAppIcon } from './Icons';

type Outcome = 'approved' | 'pending' | 'failed';

function getOutcome(status: string | null): Outcome {
  if (status === 'approved') return 'approved';
  if (status === 'pending' || status === 'in_process') return 'pending';
  return 'failed';
}

function buildMessage(outcome: Outcome, order: LastOrder | null): string {
  if (!order) {
    return outcome === 'pending'
      ? '¡Hola! Hice un pedido por Mercado Pago y el pago quedó en revisión'
      : '¡Hola! Acabo de pagar un pedido por Mercado Pago';
  }

  const lines = order.items.map((item) => {
    const size = item.size ? ` — Talle ${item.size}` : '';
    return `• ${item.name}${size} — ${formatPrice(item.price)}`;
  });
  const delivery =
    order.buyer.delivery === 'envio'
      ? `Envío a ${order.buyer.address ?? ''} (coordinar costo)`
      : 'Retiro en el local';

  return [
    outcome === 'pending'
      ? `¡Hola! Hice el pedido #${order.code} por Mercado Pago y el pago está en revisión 🛍️`
      : `¡Hola! Acabo de pagar por Mercado Pago el pedido #${order.code} 🛍️`,
    ...lines,
    outcome === 'pending'
      ? `💰 Total (pago en revisión): ${formatPrice(order.total)}`
      : `💰 Total pagado: ${formatPrice(order.total)}`,
    `Nombre: ${order.buyer.name}`,
    `Entrega: ${delivery}`,
  ].join('\n');
}

const waLink = (message: string) => `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;

export default function OrderResult() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { items, totalPrice, clearCart } = useCart();
  const { sendOrder } = useWhatsAppOrder();

  const outcome = getOutcome(params.get('collection_status') ?? params.get('status'));
  const [order] = useState(() => loadLastOrder(params.get('external_reference')));
  const titleRef = useRef<HTMLHeadingElement>(null);
  const cleared = useRef(false);

  // Pago aprobado: el carrito se vacía una sola vez.
  useEffect(() => {
    if (outcome !== 'approved' || cleared.current) return;
    cleared.current = true;
    clearCart();
  }, [outcome, clearCart]);

  useEffect(() => {
    window.scrollTo(0, 0);
    titleRef.current?.focus();
  }, []);

  // Sin una forma de abrir el carrito desde afuera del Header, "Volver a intentar" lleva a la Home,
  // donde el carrito sigue intacto.
  const retry = () => navigate('/');

  const orderWhatsApp = () => {
    if (items.length > 0) sendOrder(items, totalPrice);
    else window.open(waLink('¡Hola! Quería hacer un pedido 😊'), '_blank');
  };

  return (
    <section className="order-result" aria-labelledby="order-result-title">
      <div className="order-result__inner">
        <p className="order-result__eyebrow">
          {order ? `Pedido #${order.code}` : 'Tu pedido'}
        </p>
        <h1 id="order-result-title" ref={titleRef} tabIndex={-1} className="order-result__title">
          {outcome === 'approved' && '¡Pago aprobado!'}
          {outcome === 'pending' && 'Tu pago está en revisión'}
          {outcome === 'failed' && 'No se pudo completar el pago'}
        </h1>

        <p className="order-result__lead">
          {outcome === 'approved' && 'Ya recibimos tu pago. Avisanos por WhatsApp y coordinamos la entrega.'}
          {outcome === 'pending' &&
            'Mercado Pago está revisando el pago. Te avisamos apenas se confirme.'}
          {outcome === 'failed' &&
            'No se hizo ningún cobro. Tu pedido sigue guardado: podés volver a intentar o pedirlo por WhatsApp.'}
        </p>

        {order && outcome !== 'failed' && (
          <div className="order-result__summary">
            <ul className="order-result__items">
              {order.items.map((item, i) => (
                <li key={i} className="order-result__item">
                  <span className="order-result__item-info">
                    <span className="order-result__item-name">{item.name}</span>
                    {item.size && <span className="order-result__item-size">Talle {item.size}</span>}
                  </span>
                  <span className="order-result__item-price">{formatPrice(item.price)}</span>
                </li>
              ))}
            </ul>
            <div className="order-result__total">
              <span>{outcome === 'approved' ? 'Total pagado' : 'Total'}</span>
              <strong>{formatPrice(order.total)}</strong>
            </div>
          </div>
        )}

        {outcome === 'failed' ? (
          <div className="order-result__actions">
            <button type="button" className="order-result__cta" onClick={retry}>
              Volver a intentar
            </button>
            <button type="button" className="order-result__secondary" onClick={orderWhatsApp}>
              <WhatsAppIcon />
              Pedir por WhatsApp
            </button>
          </div>
        ) : (
          <div className="order-result__actions">
            <p className="order-result__hint">Mandanos este mensaje para coordinar la entrega.</p>
            <a
              href={waLink(buildMessage(outcome, order))}
              target="_blank"
              rel="noopener noreferrer"
              className="order-result__cta"
            >
              <WhatsAppIcon />
              Avisar por WhatsApp
            </a>
          </div>
        )}
      </div>
    </section>
  );
}
