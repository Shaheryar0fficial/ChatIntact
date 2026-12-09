/** Doorway to src/core/images (removed in phase 9). */
export {
  sniffPicture as imageTypeOf,
  pictureDimensions as imageSize,
  renameForMime as withImageExtension,
  lacksExtension as hasNoExtension,
  correctPictureNames as fixRecompressedNames,
} from '../core/images/sniff';
