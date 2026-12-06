"use client";

import { useState } from "react";

/** A product's main photo, with small thumbnails to switch between its other photos. */
export default function ProductPhotos({ name, images, src }: { name: string; images: string[]; src: (image: string) => string }) {
  const [shown, setShown] = useState(0);
  const current = images[Math.min(shown, images.length - 1)];
  return (
    <>
      <img className="is-packshot" src={src(current)} alt={images.length > 1 ? `${name}, photo ${shown + 1} of ${images.length}` : name} loading="lazy" />
      {images.length > 1 && (
        <div className="catalog-thumbs" role="group" aria-label={`${name} photos`}>
          {images.map((image, index) => (
            <button key={image} type="button" aria-pressed={index === shown} aria-label={`Photo ${index + 1}`} onClick={() => setShown(index)}>
              <img src={src(image)} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
