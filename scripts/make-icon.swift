import AppKit
import ImageIO

guard CommandLine.arguments.count == 3,
      let logo = NSImage(contentsOfFile: CommandLine.arguments[1]),
      let logoImage = logo.cgImage(forProposedRect: nil, context: nil, hints: nil),
      let context = CGContext(data: nil, width: 1024, height: 1024,
                              bitsPerComponent: 8, bytesPerRow: 0,
                              space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
  fatalError("Could not load logo or create icon canvas")
}

let background = CGPath(roundedRect: CGRect(x: 40, y: 40, width: 944, height: 944),
                        cornerWidth: 210, cornerHeight: 210, transform: nil)
context.addPath(background)
context.setFillColor(NSColor.white.cgColor)
context.fillPath()

let logoWidth: CGFloat = 840
let logoHeight = logoWidth * CGFloat(logoImage.height) / CGFloat(logoImage.width)
context.draw(logoImage, in: CGRect(x: (1024 - logoWidth) / 2,
                                   y: (1024 - logoHeight) / 2,
                                   width: logoWidth, height: logoHeight))

guard let icon = context.makeImage(),
      let destination = CGImageDestinationCreateWithURL(
        URL(fileURLWithPath: CommandLine.arguments[2]) as CFURL,
        "public.png" as CFString, 1, nil) else {
  fatalError("Could not create icon PNG")
}
CGImageDestinationAddImage(destination, icon, nil)
guard CGImageDestinationFinalize(destination) else {
  fatalError("Could not save icon PNG")
}
