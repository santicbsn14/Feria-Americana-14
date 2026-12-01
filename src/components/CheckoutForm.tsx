import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useCart } from '../context/CartContext';
import {
  STORE_ADDRESS,
  createPayment,
  formatPrice,
  loadBuyerForm,
  saveBuyerForm,
  saveLastOrder,
  toBuyer,
  validateBuyer,
} from '../lib/checkout';
import type { BuyerErrors, BuyerField, BuyerForm } from '../lib/checkout';

interface Props {
  onBack: () => void;
  /** Se sacaron prendas vendidas del carrito. `emptied`: el carrito quedó vacío. */
  onSoldOut: (message: string, emptied: boolean) => void;
}

const FIELD_ORDER: BuyerField[] = ['name', 'phone', 'address'];

export default function CheckoutForm({ onBack, onSoldOut }: Props) {
  const { items, removeItem, totalItems, totalPrice } = useCart();
  const [form, setForm] = useState<BuyerForm>(loadBuyerForm);
  const [errors, setErrors] = useState<BuyerErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState('');

  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const refs = { name: nameRef, phone: phoneRef, address: addressRef };

  // Al entrar a la vista, el foco va al primer campo.
  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const update = <K extends keyof BuyerForm>(key: K, value: BuyerForm[K]) => {
    const next = { ...form, [key]: value };
    setForm(next);
    // Después del primer intento, los errores se corrigen mientras se escribe.
    if (submitted) setErrors(validateBuyer(next));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setSubmitted(true);
    setApiError('');

    const found = validateBuyer(form);
    setErrors(found);
    const firstInvalid = FIELD_ORDER.find((f) => found[f]);
    if (firstInvalid) {
      refs[firstInvalid].current?.focus();
      return;
    }

    const buyer = toBuyer(form);
    saveBuyerForm(form);
    setLoading(true);

    const result = await createPayment(
      items.map((i) => i.product.id),
      buyer,
    );

    if (result.kind === 'ok') {
      saveLastOrder({
        orderId: result.orderId,
        code: result.code,
        items: items.map(({ product }) => ({ name: product.name, size: product.size, price: product.price })),
        total: totalPrice,
        buyer,
      });
      // El botón queda deshabilitado mientras el navegador va a Mercado Pago.
      window.location.assign(result.url);
      return;
    }

    setLoading(false);
    if (result.kind === 'unavailable' && result.unavailable.length > 0) {
      const sold = items.filter((i) => result.unavailable.includes(i.product.id));
      sold.forEach((i) => removeItem(i.product.id));
      const names = sold.map((i) => i.product.name).join(', ');
      onSoldOut(
        `Algunas prendas ya se vendieron y las sacamos de tu pedido: ${names}`,
        sold.length >= items.length,
      );
      return;
    }
    setApiError('No pudimos iniciar el pago. Probá de nuevo o mandanos el pedido por WhatsApp.');
  };

  const errorProps = (field: BuyerField) =>
    errors[field]
      ? { 'aria-invalid': true as const, 'aria-describedby': `checkout-${field}-error` }
      : {};

  const fieldError = (field: BuyerField) =>
    errors[field] ? (
      <p id={`checkout-${field}-error`} className="checkout__error">
        {errors[field]}
      </p>
    ) : null;

  return (
    <form className="checkout" onSubmit={handleSubmit} noValidate>
      <div className="checkout__body">
        <button type="button" className="checkout__back" onClick={onBack}>
          <span aria-hidden="true">←</span> Volver al pedido
        </button>

        <div className="checkout__field">
          <label htmlFor="checkout-name" className="checkout__label">
            Nombre y apellido
          </label>
          <input
            ref={nameRef}
            id="checkout-name"
            className="checkout__input"
            type="text"
            autoComplete="name"
            maxLength={60}
            value={form.name}
            onChange={(e) => update('name', e.target.value)}
            {...errorProps('name')}
          />
          {fieldError('name')}
        </div>

        <div className="checkout__field">
          <label htmlFor="checkout-phone" className="checkout__label">
            WhatsApp
          </label>
          <input
            ref={phoneRef}
            id="checkout-phone"
            className="checkout__input"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={20}
            placeholder="336 400 0000"
            value={form.phone}
            onChange={(e) => update('phone', e.target.value)}
            {...errorProps('phone')}
          />
          {fieldError('phone')}
        </div>

        <fieldset className="checkout__field checkout__delivery">
          <legend className="checkout__label">Entrega</legend>
          <label className="checkout__option">
            <input
              type="radio"
              name="delivery"
              value="retiro"
              className="checkout__radio"
              checked={form.delivery === 'retiro'}
              onChange={() => update('delivery', 'retiro')}
            />
            <span className="checkout__option-text">
              <span className="checkout__option-title">Retiro en el local</span>
              <span className="checkout__option-detail">{STORE_ADDRESS}</span>
            </span>
          </label>
          <label className="checkout__option">
            <input
              type="radio"
              name="delivery"
              value="envio"
              className="checkout__radio"
              checked={form.delivery === 'envio'}
              onChange={() => update('delivery', 'envio')}
            />
            <span className="checkout__option-text">
              <span className="checkout__option-title">Envío a domicilio</span>
              <span className="checkout__option-detail">Costo a coordinar por WhatsApp</span>
            </span>
          </label>
        </fieldset>

        {form.delivery === 'envio' && (
          <div className="checkout__field">
            <label htmlFor="checkout-address" className="checkout__label">
              Dirección
            </label>
            <input
              ref={addressRef}
              id="checkout-address"
              className="checkout__input"
              type="text"
              autoComplete="street-address"
              maxLength={120}
              placeholder="Calle, número, piso y localidad"
              value={form.address}
              onChange={(e) => update('address', e.target.value)}
              {...errorProps('address')}
            />
            {fieldError('address')}
          </div>
        )}

        <p className="checkout__note">
          Por Mercado Pago pagás solo las prendas. Si elegiste envío, el costo lo coordinamos por WhatsApp.
        </p>

        <div className="checkout__summary">
          <div className="cart__total">
            <span>
              {totalItems} {totalItems === 1 ? 'prenda' : 'prendas'}
            </span>
            <strong>{formatPrice(totalPrice)}</strong>
          </div>

          {apiError && (
            <p className="checkout__api-error" role="alert">
              {apiError}
            </p>
          )}

          <button type="submit" className="checkout__submit" disabled={loading} aria-busy={loading}>
            {loading ? 'Preparando el pago…' : `Ir a pagar ${formatPrice(totalPrice)}`}
          </button>
        </div>
      </div>
    </form>
  );
}
