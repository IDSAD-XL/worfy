Pod::Spec.new do |s|
  s.name = 'WorfyLink'
  s.version = '0.1.0'
  s.summary = 'The link between a phone and worfy'
  s.license = 'UNLICENSED'
  s.author = 'worfy'
  s.homepage = 'https://example.com'
  s.platforms = { :ios => '17.0' }
  s.swift_version = '5.9'
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
  s.source_files = '**/*.swift'
end
