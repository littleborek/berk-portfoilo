import AVFoundation
import Foundation
func render() throws {
let source = URL(fileURLWithPath: CommandLine.arguments[1])
let destination = URL(fileURLWithPath: CommandLine.arguments[2])
let rate = Float(CommandLine.arguments[3])!
let input = try AVAudioFile(forReading: source)
let engine = AVAudioEngine()
let player = AVAudioPlayerNode()
let timePitch = AVAudioUnitTimePitch()
timePitch.rate = rate
timePitch.pitch = 0
engine.attach(player)
engine.attach(timePitch)
engine.connect(player, to: timePitch, format: input.processingFormat)
engine.connect(timePitch, to: engine.mainMixerNode, format: input.processingFormat)
try engine.enableManualRenderingMode(.offline, format: input.processingFormat, maximumFrameCount: 4096)
let output = try AVAudioFile(forWriting: destination, settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: input.processingFormat.sampleRate, AVNumberOfChannelsKey: input.processingFormat.channelCount, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false])
player.scheduleFile(input, at: nil)
try engine.start()
player.play()
let buffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: engine.manualRenderingMaximumFrameCount)!
let target = AVAudioFramePosition(Double(input.length) / Double(rate))
var attempts = 0
while engine.manualRenderingSampleTime < target {
 let count = min(engine.manualRenderingMaximumFrameCount, AVAudioFrameCount(target - engine.manualRenderingSampleTime))
 let status = try engine.renderOffline(count, to: buffer)
 switch status {
 case .success: try output.write(from: buffer)
 case .cannotDoInCurrentContext: attempts += 1; if attempts > 100 { fatalError("Rendering stalled") }
 case .insufficientDataFromInputNode: fatalError("Insufficient input")
 case .error: fatalError("Render error")
 @unknown default: fatalError("Unknown render status")
 }
}
player.stop()
engine.stop()
print("Saved pitch-preserving \(rate)x audio: \(destination.path)")

}
try render()
