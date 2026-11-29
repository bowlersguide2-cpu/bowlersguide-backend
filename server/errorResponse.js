export function getPublicErrorResponse(error) {
  if (error?.code === 11000 && error?.keyPattern?.slug) {
    return {
      status: 409,
      message: 'A product with this URL slug already exists. Rename the product or try again to generate a unique slug.',
    };
  }

  if (error?.code === 11000) {
    return { status: 409, message: 'A record with the same unique value already exists.' };
  }

  if (error?.name === 'MulterError') {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return { status: 413, message: 'Each image must be 5 MB or smaller.' };
    }
    if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      return { status: 400, message: 'You can upload up to 12 images per product using the image upload field.' };
    }
    return { status: 400, message: 'The image upload was rejected. Check the selected files and try again.' };
  }

  if (error?.code === 'R2_NOT_CONFIGURED') {
    return { status: 503, message: 'Image storage is not configured. Contact the site administrator.' };
  }
  if (error?.code === 'R2_UPLOAD_FAILED') {
    return {
      status: 502,
      message: 'The image could not be stored in Cloudflare R2. Check the bucket write permissions and try again.',
    };
  }
  if (error?.code === 'INVALID_IMAGE') {
    return { status: 400, message: 'The image file could not be processed. Try a valid JPEG, PNG, WEBP, or GIF image.' };
  }
  if (error?.code === 'INVALID_IMAGE_TYPE') {
    return { status: 400, message: 'Only JPEG, PNG, WEBP, and GIF images can be uploaded.' };
  }
  if (error?.code === 'IMAGE_TOO_LARGE') {
    return { status: 413, message: 'Each image must be 5 MB or smaller.' };
  }
  if (error?.name === 'ValidationError') {
    const details = Object.values(error.errors || {})
      .map((item) => `${item.path}: ${item.message}`)
      .join('; ');
    return {
      status: 400,
      message: details ? `The product could not be saved: ${details}` : 'The product data is invalid.',
    };
  }

  return { status: 500, message: 'Internal server error' };
}
