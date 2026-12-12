import { Link } from 'react-router-dom';
import { discountPercent, productImages } from '../data/products';
import { useWishlist } from '../context/WishlistContext';
import { useToast } from '../context/ToastContext';
import { useLang } from '../context/LangContext';
import ProductImage from './ProductImage';
import Price from './Price';
import { BagIcon, HeartIcon } from './Icons';
import { hasAvailableVariant } from '../data/variantAvailability';
import { cloudinaryUrl, responsiveCardUrls } from '../config';

const preloadedDetailImages = new Set();

function preloadDetailImage(src) {
  const imageUrl = cloudinaryUrl(src, 'detail');
  if (!imageUrl || preloadedDetailImages.has(imageUrl)) return;

  const image = new Image();
  preloadedDetailImages.add(imageUrl);
  image.fetchPriority = 'high';
  image.onload = image.onerror = () => preloadedDetailImages.delete(imageUrl);
  image.src = imageUrl;
}

export default function ProductCard({ product }) {
  const { has, toggle } = useWishlist();
  const toast = useToast();
  const { t } = useLang();
  const pct = discountPercent(product);
  const gallery = productImages(product);
  const wished = has(product.id);
  const link = `/product/${product.id}`;
  const soldOut = product.soldOut === true;
  const noAvailableVariant = soldOut || !hasAvailableVariant(product);
  const primaryUrls = responsiveCardUrls(gallery[0] || '');
  const altUrls = responsiveCardUrls(gallery[1] || '');
  const productSizes = '(max-width: 600px) 180px, (max-width: 1100px) 320px, 500px';

  return (
    <article className={`card ${noAvailableVariant ? 'is-sold-out' : ''}`}>
      <div className="card-media">
        <Link to={link} aria-label={product.name} onPointerDown={() => preloadDetailImage(gallery[0])}>
          <ProductImage
            src={primaryUrls.mobile || primaryUrls.desktop}
            srcSet={primaryUrls.mobile !== primaryUrls.desktop ? `${primaryUrls.mobile} 360w, ${primaryUrls.desktop} 500w` : undefined}
            sizes={productSizes}
            alt={product.name}
          />
          {gallery[1] && (
            <img
              className="card-alt"
              src={altUrls.mobile || altUrls.desktop}
              srcSet={altUrls.mobile !== altUrls.desktop ? `${altUrls.mobile} 360w, ${altUrls.desktop} 500w` : undefined}
              sizes={productSizes}
              alt=""
              aria-hidden="true"
              loading="lazy"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          )}
        </Link>
        <div className="badges">
          {pct > 0 && <span className="badge badge-sale">-{pct}%</span>}
          {noAvailableVariant && <span className="badge badge-sold-out">{t('admin.soldOut')}</span>}
        </div>
        <button
          className={`wish ${wished ? 'on' : ''}`}
          onClick={() => {
            toggle(product.id);
            toast(wished ? 'product.removedWishlist' : 'product.savedWishlist', wished ? 'wishlist-remove' : 'wishlist');
          }}
          aria-pressed={wished}
          aria-label={wished ? t('product.removeWishlist') : t('product.addWishlist')}
        >
          <HeartIcon filled={wished} size={18} />
        </button>
      </div>

      <div className="card-body">
        <Link to={link} className="card-title" onPointerDown={() => preloadDetailImage(gallery[0])}>{product.name}</Link>
        <Price product={product} />

        <Link className="btn btn-full" to={`${link}#pick`} onPointerDown={() => preloadDetailImage(gallery[0])}>
          <BagIcon size={16} /> {noAvailableVariant ? t('admin.soldOut') : t('product.addToCart')}
        </Link>
      </div>
    </article>
  );
}
