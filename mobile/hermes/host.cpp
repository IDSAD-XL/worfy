// The Hermes of the phone app as a program on a Mac: `host <bundle> <input>` runs the bundle, JavaScript or bytecode, with the
// text of <input> in the global INPUT and a `print` that writes a line to stdout. engine.mjs compiles it.
#include <fstream>
#include <hermes/hermes.h>
#include <iostream>
#include <iterator>
#include <jsi/jsi.h>
#include <stdexcept>
#include <string>

using namespace facebook;

static std::string read(const char *path) {
  std::ifstream file(path, std::ios::binary);
  if (!file) throw std::runtime_error(std::string("cannot read ") + path);
  return {std::istreambuf_iterator<char>(file), {}};
}

int main(int count, char **given) {
  if (count != 3) {
    std::cerr << "host <bundle> <input>\n";
    return 2;
  }
  try {
    auto runtime = facebook::hermes::makeHermesRuntime();
    jsi::Runtime &js = *runtime;
    js.global().setProperty(js, "print", jsi::Function::createFromHostFunction(js, jsi::PropNameID::forAscii(js, "print"), 1,
      [](jsi::Runtime &js, const jsi::Value &, const jsi::Value *args, size_t) {
        std::cout << args[0].toString(js).utf8(js) << "\n";
        return jsi::Value::undefined();
      }));
    js.global().setProperty(js, "INPUT", jsi::String::createFromUtf8(js, read(given[2])));
    js.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(read(given[1])), given[1]);
    return 0;
  } catch (const jsi::JSError &error) {
    std::cerr << error.what() << "\n" << error.getStack() << "\n";
  } catch (const std::exception &error) {
    std::cerr << error.what() << "\n";
  }
  return 1;
}
